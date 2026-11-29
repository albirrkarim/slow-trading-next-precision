/**
 * Indicator market feed — the feature pipeline's kline I/O for every
 * configured indicator instance. One base-candle read per symbol per tick
 * (1m when any instance needs it, else 5m) is aggregated into each
 * instance's interval and folded into its running state at
 * `state.features.acc[paramsKey][symbol]`.
 *
 * Environment-neutral: reads through `context.adapter.market` — the live
 * feed's closed-kline buffer when wired (production/sandbox), REST/dataset
 * backfill otherwise (backtest). Never imports an environment adapter.
 */
import type { RuntimeContext } from "@/lib/precision/types";
import type { Kline } from "@/lib/system/types/market";

import indicatorCandles from "./candles";
import indicatorConfig from "../config";
import { INDICATOR_INTERVAL_MS } from "../constants";
import indicatorRegistry from "../registry";
import type { FeatureIndicatorConfig, IndicatorAccumulator } from "../types";

interface DueInstance {
  acc: IndicatorAccumulator;
  cfg: FeatureIndicatorConfig;
  fromMs: number;
  intervalMs: number;
}

/** Where one fold pass reads base candles from. */
export interface IndicatorFoldSource {
  /** Marks the symbols the live feed must cover; absent without a feed. */
  track?(symbols: string[], interval: "1m" | "5m"): void;
  /** Closed candles the live feed already holds, or undefined to backfill. */
  closedKlines?(
    symbol: string,
    interval: "1m" | "5m",
    sinceOpenTime: number,
  ): Kline[] | undefined;
  /** Backfill read for windows the live feed cannot serve. */
  getKlines(params: {
    symbol: string;
    interval: "1m" | "5m";
    startTime: number;
    endTime: number;
  }): Promise<Kline[]>;
}

/**
 * Folds every newly closed candle into each enabled instance for the given
 * symbols and returns the running states (`acc[paramsKey][symbol]`).
 * Instances sharing params share one running state, keyed by params so
 * renaming an id never re-warms. A state with no complete candle pending is
 * skipped without any read, so large intervals cost nothing between their
 * boundaries. States no instance reads any more are dropped.
 *
 * Caller-neutral: the engine passes its configured indicators and coins,
 * the alert runner passes its own — one fold, one math.
 */
async function fold(params: {
  instances: FeatureIndicatorConfig[];
  /** Running states from the previous pass. */
  acc: Record<string, Record<string, IndicatorAccumulator>> | undefined;
  symbols: string[];
  now: number;
  source: IndicatorFoldSource;
}): Promise<Record<string, Record<string, IndicatorAccumulator>>> {
  const { instances, now, source, symbols } = params;

  const byKey = new Map<string, FeatureIndicatorConfig>();
  for (const cfg of instances) {
    const key = indicatorConfig.key(cfg);
    if (!byKey.has(key)) byKey.set(key, cfg);
  }
  // Keep only running state an enabled instance still reads.
  const accs: Record<string, Record<string, IndicatorAccumulator>> = {};
  for (const key of byKey.keys()) accs[key] = params.acc?.[key] ?? {};

  if (byKey.size === 0 || symbols.length === 0) return accs;

  const base = instances.some((cfg) => cfg.interval === "1m") ? "1m" : "5m";
  const baseMs = INDICATOR_INTERVAL_MS[base];
  source.track?.(symbols, base);

  for (const symbol of symbols) {
    const due: DueInstance[] = [];
    for (const [key, cfg] of byKey) {
      const definition = indicatorRegistry.of(cfg);
      let acc = accs[key][symbol];
      if (!acc || definition.state.stale(acc, cfg, now)) {
        acc = accs[key][symbol] = definition.state.create(cfg, now);
      }
      const intervalMs = INDICATOR_INTERVAL_MS[cfg.interval];
      const fromMs =
        acc.t > 0 ? acc.t + intervalMs : definition.state.warmupStartMs(cfg, now);
      // No candle of this interval can have closed since the cursor.
      if (fromMs + intervalMs > now) continue;
      due.push({ acc, cfg, fromMs, intervalMs });
    }
    if (due.length === 0) continue;

    const startTime = Math.min(...due.map((item) => item.fromMs));
    const klines = (
      source.closedKlines?.(symbol, base, startTime) ??
      (await source.getKlines({ endTime: now, interval: base, startTime, symbol }))
    ).filter((kline) => kline[6] <= now);

    for (const item of due) {
      const candles = indicatorCandles.aggregate(klines, {
        baseMs,
        fromMs: item.fromMs,
        intervalMs: item.intervalMs,
        nowMs: now,
      });
      const definition = indicatorRegistry.of(item.cfg);
      for (const candle of candles) {
        if (candle.t > item.acc.t) definition.state.fold(item.acc, candle, item.cfg);
      }
    }
  }
  return accs;
}

/**
 * Folds the engine's configured indicators (`management.indicators`) for
 * its coins. Symbols follow `vPointsMap` keys (configured coins,
 * open-position coins, BTC context).
 */
async function update(context: RuntimeContext): Promise<void> {
  // BOTH:INDICATOR_FEATURES — same feed in backtest, sandbox, and live.
  const { adapter, state } = context;
  const store = (state.features ??= { coins: {}, shared: {} });
  const marketType =
    state.config.management.tradingMode === "futures" ? "FUTURES" : "SPOT";
  const live = adapter.market.live;

  store.acc = await fold({
    acc: store.acc,
    instances: indicatorConfig.resolve(state.config.management.indicators),
    now: state.currentTime,
    source: {
      closedKlines: live
        ? (symbol, interval, sinceOpenTime) =>
            live.closedKlines(symbol, interval, sinceOpenTime)
        : undefined,
      getKlines: ({ endTime, interval, startTime, symbol }) =>
        adapter.market.getKlines({
          endTime,
          exactDate: true,
          interval,
          marketType,
          startTime,
          symbol: `${symbol}_USDT`,
        }),
      track: live ? (symbols, interval) => live.track(symbols, interval) : undefined,
    },
    symbols: Object.keys(state.vPointsMap),
  });
}

const indicatorFeed = { fold, update } as const;

export default indicatorFeed;
