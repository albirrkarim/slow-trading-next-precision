import indicators from "@/lib/features/indicators";
import alertMessage from "@/lib/system/alerts/message";
import alertRules from "@/lib/system/alerts/rules";
import alertVPoints from "@/lib/system/alerts/vpoints";
import type {
  ManualAlertConfig,
  ManualAlertMoveState,
  ManualAlertRuleStatus,
  ManualAlertState,
  ManualAlertVPointState,
} from "@/lib/system/alerts/types";
import { systemLog } from "@/lib/system/logging";
import { systemNotif } from "@/lib/system/notification";
import { runtimeAlerts, runtimeStorage } from "@/lib/system/storage";

import manualMarket from "./manual-market";

// PROD:MANUAL_ALERT_RUNNER — the operator's alert rules run on their own
// loop, once a minute on closed candles, whether or not the trading runner
// is on. It shares the trading engine's kline stream and indicator math but
// none of its state: its indicators, coins and memory are its own, so an
// alert can never change an automatic trade — and it only notifies.

const MINUTE_MS = 60_000;

interface AlertRunnerMemory {
  running: boolean;
  lastRunAt?: number;
  rules: Record<string, ManualAlertRuleStatus>;
}

const scope = globalThis as unknown as { precisionAlertRunner?: AlertRunnerMemory };
const memory = (scope.precisionAlertRunner ??= { rules: {}, running: false });

/**
 * Checks every enabled rule once: folds the rules' indicators over the
 * newly closed candles, evaluates each rule, and notifies for the ones that
 * just turned true. Returns the per-rule status shown in the Alerts panel.
 */
async function check(config: ManualAlertConfig, state: ManualAlertState, now: number): Promise<{
  state: ManualAlertState;
  rules: Record<string, ManualAlertRuleStatus>;
}> {
  const rules = config.rules.filter((rule) => rule.on);
  const statuses: Record<string, ManualAlertRuleStatus> = {};
  if (rules.length === 0) return { rules: statuses, state: {} };

  const source = await manualMarket.open(now);
  const { exchangeType, market, marketType } = source;

  // Only instances a rule actually reads are computed.
  const wanted = new Set(rules.flatMap(alertRules.indicatorIds));
  const instances = indicators.config
    .enabled(config.indicators)
    .filter((item) => wanted.has(item.id));
  const symbols = [...new Set(rules.map((rule) => rule.symbol))];
  const base = instances.some((item) => item.interval === "1m") ? "1m" : "5m";
  const live = market.live;
  live?.track(symbols, base);
  // Fresh volatility points: the runner's own detector on 5m candles, for
  // the coins whose rules check them. Otherwise the engine's stored points.
  const fresh = config.vp?.mode === "fresh" ? config.vp : undefined;
  const vpSymbols = symbols.filter((symbol) =>
    rules.some((rule) => rule.symbol === symbol && alertRules.usesVPoints(rule)),
  );
  // Moves since the latest point are counted on 5m closes, from either source.
  const moveSymbols = symbols.filter((symbol) =>
    rules.some((rule) => rule.symbol === symbol && alertRules.usesMoves(rule)),
  );
  live?.track(fresh ? vpSymbols : moveSymbols, alertVPoints.INTERVAL);
  const nextVp: Record<string, ManualAlertVPointState> = {};
  const nextMv: Record<string, ManualAlertMoveState> = {};

  const acc = await indicators.feed.fold({
    acc: state.acc,
    instances,
    now,
    source: {
      closedKlines: live
        ? (symbol, interval, since) => live.closedKlines(symbol, interval, since)
        : undefined,
      getKlines: ({ endTime, interval, startTime, symbol }) =>
        market.getKlines({
          endTime,
          exactDate: true,
          interval,
          marketType,
          startTime,
          symbol: `${symbol}_USDT`,
        }),
    },
    symbols,
  });
  // Coins no rule watches any more stop costing memory.
  for (const bySymbol of Object.values(acc)) {
    for (const symbol of Object.keys(bySymbol)) {
      if (!symbols.includes(symbol)) delete bySymbol[symbol];
    }
  }

  const nextRules: NonNullable<ManualAlertState["rules"]> = {};
  for (const symbol of symbols) {
    const symbolRules = rules.filter((rule) => rule.symbol === symbol);
    // A failed read keeps the detector where it was.
    const previousVp = fresh && vpSymbols.includes(symbol) ? state.vp?.[symbol] : undefined;
    if (previousVp) nextVp[symbol] = previousVp;
    const previousMv = moveSymbols.includes(symbol) ? state.mv?.[symbol] : undefined;
    if (previousMv) nextMv[symbol] = previousMv;
    try {
      const price = await manualMarket.price(source, symbol, base);
      if (price === undefined) throw new Error(`No price for ${symbol}.`);
      let vPoint: { id: string; l: "T" | "B"; lvl: number; p: number; t: number } | undefined;
      if (!fresh) {
        vPoint = (
          await runtimeStorage.vpoints.read({
            exchangeType,
            symbol,
          })
        ).at(-1);
      } else if (vpSymbols.includes(symbol)) {
        const since = alertVPoints.fromMs(previousVp, fresh, now);
        const klines = (
          live?.closedKlines(symbol, alertVPoints.INTERVAL, since) ??
          (await market.getKlines({
            endTime: now,
            exactDate: true,
            interval: alertVPoints.INTERVAL,
            marketType,
            startTime: since,
            symbol: `${symbol}_USDT`,
          }))
        ).filter((kline) => kline[6] <= now);
        const detector = alertVPoints.advance({ klines, source: fresh, state: previousVp, symbol });
        if (detector) nextVp[symbol] = detector;
        vPoint = detector?.last;
      }
      let moved: ManualAlertMoveState | undefined;
      if (vPoint && moveSymbols.includes(symbol)) {
        const since = alertVPoints.move.fromMs(previousMv, vPoint);
        const klines = (
          live?.closedKlines(symbol, alertVPoints.INTERVAL, since) ??
          (await market.getKlines({
            endTime: now,
            exactDate: true,
            interval: alertVPoints.INTERVAL,
            marketType,
            startTime: since,
            symbol: `${symbol}_USDT`,
          }))
        ).filter((kline) => kline[6] <= now);
        moved = alertVPoints.move.advance({ klines, point: vPoint, price, state: previousMv });
        nextMv[symbol] = moved;
      }
      const snapshot = {
        ind: indicators.derive({
          acc,
          context: { markPrice: price, signalPrice: vPoint?.p },
          instances,
          symbol,
        }),
        price,
        vPoint: vPoint && {
          l: vPoint.l,
          lvl: Number(vPoint.lvl),
          ...(moved ? { down: moved.down, up: moved.up } : {}),
        },
      };

      for (const rule of symbolRules) {
        const previous = state.rules?.[rule.id];
        const evaluation = alertRules.evaluate(rule, config.indicators, snapshot);
        const plan = alertRules.resolvePlan(rule, config.indicators, snapshot);
        const notify = alertRules.shouldNotify({ met: evaluation.met, now, previous, rule });
        if (notify) {
          const { message, title } = alertMessage.build({
            evaluation,
            origin: config.origin,
            plan,
            price,
            rule,
          });
          await systemNotif.central({
            dashboard: "PRECISION",
            dedupeKey: `manual-alert:${rule.id}:${Math.floor(now / MINUTE_MS)}`,
            key: "NOTIF_MANUAL_ALERT",
            message,
            title,
          });
        }
        const firedAt = notify ? now : previous?.t;
        nextRules[rule.id] = { met: evaluation.met, ...(firedAt ? { t: firedAt } : {}) };
        statuses[rule.id] = { evaluation, firedAt, plan, price, t: now };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const rule of symbolRules) {
        // Keep the armed state: a failed read must not re-fire on recovery.
        if (state.rules?.[rule.id]) nextRules[rule.id] = state.rules[rule.id];
        statuses[rule.id] = { error: message, firedAt: state.rules?.[rule.id]?.t, t: now };
      }
    }
  }

  return {
    rules: statuses,
    state: {
      acc,
      rules: nextRules,
      ...(Object.keys(nextVp).length > 0 ? { vp: nextVp } : {}),
      ...(Object.keys(nextMv).length > 0 ? { mv: nextMv } : {}),
    },
  };
}

/** Runs one check now; a check already in flight is not doubled. */
async function once(): Promise<void> {
  if (memory.running) return;
  memory.running = true;
  try {
    const [config, state] = await Promise.all([
      runtimeAlerts.config.load(),
      runtimeAlerts.state.load(),
    ]);
    const now = Date.now();
    const result = await check(config, state, now);
    await runtimeAlerts.state.save(result.state);
    memory.rules = result.rules;
    memory.lastRunAt = now;
  } catch (error) {
    systemLog.error("[alerts] check failed", error);
  } finally {
    memory.running = false;
  }
}

/** What the Alerts panel shows: when rules were last checked and each one's result. */
function status(): { lastRunAt?: number; rules: Record<string, ManualAlertRuleStatus> } {
  return { lastRunAt: memory.lastRunAt, rules: memory.rules };
}

const productionAlerts = {
  check,
  run: { once },
  status,
} as const;

export default productionAlerts;
