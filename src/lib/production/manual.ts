import monitoring from "@/lib/precision/monitoring";
import type {
  RuntimeManualOpenOutcome,
  RuntimeManualPassResult,
} from "@/lib/precision/monitoring/manual";
import type { ManualPositionRequest } from "@/lib/system/trading/manual-position";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import planExit from "@/lib/system/trading/plan-exit";
import positionRules from "@/lib/system/trading/position-rules";
import type { PositionPlan } from "@/lib/system/trading/types";
import singleton from "./singleton";

function normalizeSymbol(symbol: string): string {
  return String(symbol || "").trim().toUpperCase();
}

/**
 * Forces an operator entry on one symbol for one account. The decision is
 * level-gated like a normal signal unless `bypass` relaxes it to any
 * non-neutral latest point.
 */
async function forceEntry(params: {
  accountSlug: string;
  symbol: string;
  bypass?: boolean;
}): Promise<RuntimeManualPassResult> {
  const runtime = singleton.get();
  const symbol = normalizeSymbol(params.symbol);
  return runtime.runManual(
    (context) =>
      monitoring.manual.run(context, {
        bypass: params?.bypass,
        disableEntry: true,
        forceEntries: [
          { accountSlug: params.accountSlug, symbols: [symbol] },
        ],
      }),
    { overrideRunnerGate: true },
  );
}

/**
 * Forces an operator exit on one symbol. The position's `control.forceExit`
 * flag flows through the shared exit decision and adapter gates.
 */
async function forceExit(params: {
  accountSlug?: string;
  symbol: string;
  /** Hedge-mode leg targeting; omitted exits every direction on the symbol. */
  direction?: "LONG" | "SHORT";
}): Promise<RuntimeManualPassResult> {
  const runtime = singleton.get();
  const symbol = normalizeSymbol(params.symbol);
  return runtime.runManual(
    (context) =>
      monitoring.manual.run(context, {
        disableEntry: true,
        forceExits: [
          {
            accountSlug: params.accountSlug,
            direction: params.direction,
            symbols: [symbol],
          },
        ],
      }),
    { overrideRunnerGate: true },
  );
}

/**
 * Opens one operator position from /live with its own Trading config, or —
 * with `dryRun` — only reports what the request would do. Serialized with
 * the engine's stages; the mode (sandbox or live) is the engine's.
 */
async function openPosition(
  request: ManualPositionRequest,
  options?: {
    dryRun?: boolean;
    /** Open only when the engine runs in this mode (a pending entry's own). */
    mode?: "live" | "sandbox";
  },
): Promise<RuntimeManualOpenOutcome & { modeMismatch?: boolean }> {
  // PROD:MANUAL_POSITION_FROM_LIVE
  const runtime = singleton.get();
  let engineMode: string | undefined;
  const result = await runtime.runManual(
    async (context) => {
      engineMode = context.state.mode;
      // PROD:PENDING_ENTRY — decided inside the serialized pass, from the
      // engine's own mode, so nothing can slip in between check and order.
      if (options?.mode && context.state.mode !== options.mode) return undefined;
      return monitoring.manual.run(context, {
        disableEntry: true,
        dryRun: options?.dryRun,
        openPositions: [request],
      });
    },
    { overrideRunnerGate: true },
  );
  if (!result) {
    return {
      accountSlug: request.accountSlug,
      blockReason: `Armed in ${options?.mode}, but the engine runs in ${engineMode}. A pending entry only opens in the mode it was armed in.`,
      executed: false,
      modeMismatch: true,
      symbol: normalizeSymbol(request.symbol),
    };
  }
  return (
    result.opened[0] ?? {
      accountSlug: request.accountSlug,
      blockReason: "The engine did not evaluate the request.",
      executed: false,
      symbol: normalizeSymbol(request.symbol),
    }
  );
}

/**
 * Replaces the take profit, stop loss and timeout of one open position's
 * plan, serialized with the engine's stages. A level left out is removed.
 * The "next volatility point" exit is kept as it is, and so are the coin
 * rules unless a list is given. Refused, with the
 * reason, when a level would close the position at the current price.
 */
async function setPositionPlan(params: {
  accountSlug: string;
  symbol: string;
  direction?: "LONG" | "SHORT";
  /** `coins` left out keeps the position's coin rules; an empty list removes them. */
  plan: Pick<PositionPlan, "tp" | "sl" | "exp" | "tpRetracePrice" | "coins">;
}): Promise<{ plan?: PositionPlan; error?: string }> {
  // PROD:MANUAL_POSITION_PLAN_EDIT
  const symbol = normalizeSymbol(params.symbol);
  return singleton.get().runManual(
    async (context) => {
      const position = context.state.openPositions.find(
        (item) =>
          !item.closed &&
          item.account === params.accountSlug &&
          item.symbol.toUpperCase() === symbol &&
          (!params.direction || item.direction === params.direction),
      );
      if (!position) return { error: `No open ${symbol} position for this account.` };

      const price = context.state.markPriceMap[symbol]?.price;
      if (!Number.isFinite(price) || !(Number(price) > 0)) {
        return { error: `No price available for ${symbol} yet.` };
      }
      const { exp, sl, tp, tpRetracePrice } = params.plan;
      const current = position.strategy.plan;
      const coinPoints = (coin: string) => context.state.vPointsMap[coin];
      const next = planExit.normalize({
        // BOTH:PLAN_COIN_EXIT — a rule already on the plan keeps its marker;
        // a new one counts from the coin's latest point now.
        coins:
          params.plan.coins === undefined
            ? current?.coins
            : planExit.coins.stamp({ existing: current?.coins, points: coinPoints, rules: params.plan.coins }),
        exp,
        sl,
        tp,
        tpRetracePrice,
        // An unchanged retrace line stays armed; a moved one waits to be passed again.
        tpRetraceArmedAt: tpRetracePrice === current?.tpRetracePrice ? current?.tpRetraceArmedAt : undefined,
        vp: current?.vp,
      });
      const error = planExit.invalidReason({
        // Only rules given now are checked: a kept rule that holds closes on the next pass anyway.
        coinPoints: params.plan.coins === undefined ? undefined : coinPoints,
        direction: position.direction,
        now: context.state.currentTime,
        plan: next,
        price: price as number,
      });
      if (error) return { error };

      if (next) position.strategy.plan = next;
      else delete position.strategy.plan;
      await context.adapter.onStateChange?.(context, position.account);
      return { plan: next };
    },
    { overrideRunnerGate: true },
  );
}

/**
 * Replaces the rules one open position runs under — its own Trading config
 * (averaging and exit rules) and the "close on the next volatility point"
 * exit — serialized with the engine's stages. A position that followed the
 * account's Trading settings keeps its own config from then on. When the
 * averaging settings change, the steps still waiting are rebuilt and the
 * account's averaging reserve moves with them; refused, with the reason,
 * when the balance cannot fund a larger reserve.
 */
async function setPositionRules(params: {
  accountSlug: string;
  symbol: string;
  direction?: "LONG" | "SHORT";
  trading: RuntimeAccountTradingConfig;
  exitOnNextVPoint?: boolean;
}): Promise<{ error?: string; ladderChanged?: boolean; reserveDeltaUsdt?: number }> {
  // PROD:MANUAL_POSITION_RULES_EDIT
  const symbol = normalizeSymbol(params.symbol);
  return singleton.get().runManual(
    async (context) => {
      const position = context.state.openPositions.find(
        (item) =>
          !item.closed &&
          item.account === params.accountSlug &&
          item.symbol.toUpperCase() === symbol &&
          (!params.direction || item.direction === params.direction),
      );
      if (!position) return { error: `No open ${symbol} position for this account.` };

      const balance = context.helper.getAccountBalance(position.account);
      const spendable = Number.isFinite(balance.spendable)
        ? balance.spendable
        : balance.available - balance.reserved - balance.safeHaven;
      const result = positionRules.change({
        accountTrading: context.helper.getAccountConfig(position.account),
        exitOnNextVPoint: params.exitOnNextVPoint,
        latestVPointT: context.state.vPointsMap[symbol]?.at(-1)?.t,
        position,
        spendableUsdt: Math.max(0, spendable),
        trading: params.trading,
      });
      if ("error" in result) return { error: result.error };

      position.trading = result.trading;
      position.strategy.averaging = result.averaging;
      if (result.plan) position.strategy.plan = result.plan;
      else delete position.strategy.plan;
      if (result.reserveDeltaUsdt !== 0) {
        balance.reserved = Math.max(0, balance.reserved + result.reserveDeltaUsdt);
        balance.spendable = Math.max(0, balance.available - balance.reserved - balance.safeHaven);
      }
      await context.adapter.onStateChange?.(context, position.account);
      return { ladderChanged: result.ladderChanged, reserveDeltaUsdt: result.reserveDeltaUsdt };
    },
    { overrideRunnerGate: true },
  );
}

/** Grouped manual operations over the production runtime for API routes. */
const productionManual = {
  entry: forceEntry,
  exit: forceExit,
  position: {
    open: openPosition,
    setPlan: setPositionPlan,
    setRules: setPositionRules,
  },
} as const;

export default productionManual;
export { productionManual };
export type { RuntimeManualOpenOutcome, RuntimeManualPassResult };
