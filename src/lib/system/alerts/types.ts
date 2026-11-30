/**
 * Manual-trading alerts — rules the operator writes on /live. A rule watches
 * one coin through the operator's own indicator list (separate from the
 * indicators automatic trading uses) and, when its conditions turn true,
 * sends a notification with a suggested plan. Rules never open a trade.
 * Pure types; persisted shapes use short field names.
 */
import type {
  CoinIndicators,
  FeatureIndicatorConfig,
  IndicatorAccumulator,
} from "@/lib/features/indicators/types";
import type { PositionDirection } from "../trading/types";
import type { PredictorMemory } from "../utils/vpoints";

/**
 * A price read from an indicator instance: an EMA value, a Supertrend
 * line, or a VWAP — optionally `band` standard deviations away from it
 * (`band: 1` is VWAP + 1σ, `band: -2` is VWAP − 2σ).
 */
export interface ManualAlertLevel {
  /** Indicator instance id from the alert indicator list. */
  ind: string;
  /** VWAP only: σ multiples from the VWAP price. */
  band?: number;
}

/** One comparison inside a rule. */
export type ManualAlertCondition =
  /** A Supertrend instance points up or down. */
  | { k: "trend"; ind: string; is: "up" | "down" }
  /** The price is above or below an indicator level. */
  | ({ k: "price"; op: "above" | "below" } & ManualAlertLevel)
  /** The coin's latest stored volatility point has reached an absolute level. */
  | { k: "vpoint"; min: number; side?: "T" | "B" }
  /**
   * A new volatility point formed: true on the one check that first sees it.
   * Optionally only a top or a bottom, and only at level `min` or beyond.
   */
  | { k: "vnew"; min?: number; side?: "T" | "B" }
  /**
   * How far the price has moved away from the latest volatility point since
   * it formed: its largest rise (`up`) or drop (`down`), percent of the
   * point's price, at least (`gte`) or at most (`lte`) `pct`.
   */
  | { k: "vmove"; dir: "up" | "down"; op: "gte" | "lte"; pct: number }
  /**
   * The latest closed candle on timeframe `tf` moved at least `pct` percent
   * from its open to its close (the body): up, down, or either way.
   */
  | { k: "candle"; tf: ManualAlertCandleTf; dir: "up" | "down" | "any"; pct: number }
  /**
   * The latest closed candle on timeframe `tf` traded at least `x` times the
   * average volume of the 20 candles before it.
   */
  | { k: "volume"; tf: ManualAlertCandleTf; x: number };

/** Timeframes the candle checks read. */
export type ManualAlertCandleTf = "1m" | "5m" | "15m" | "1h" | "4h";

/** The latest closed candle on one timeframe, as the candle checks read it. */
export interface ManualAlertCandle {
  /** Open time, ms. */
  t: number;
  /** Close minus open, percent of the open: positive up, negative down. */
  body: number;
  vol: number;
  /** Average volume of the 20 candles before it; undefined with too few. */
  avgVol?: number;
}

/** A plan price: a percent away from the alert price, or an indicator level. */
export type ManualAlertTarget = { pct: number } | ManualAlertLevel;

/** The trade the alert suggests; the operator still opens it by hand. */
export interface ManualAlertPlan {
  dir: PositionDirection;
  tp?: ManualAlertTarget;
  sl?: ManualAlertTarget;
  /** Timeout in hours from the alert. */
  expH?: number;
}

export interface ManualAlertRule {
  id: string;
  name: string;
  /** Base symbol, e.g. `SOL`. */
  symbol: string;
  on: boolean;
  /** `all`: every condition must hold; `any`: one is enough. */
  when: "all" | "any";
  if: ManualAlertCondition[];
  plan?: ManualAlertPlan;
  /** Minutes before the rule may notify again. */
  cooldownM: number;
}

/**
 * Where "volatility point" checks read their points from: the engine's
 * stored points (only coins in Symbols, the engine's thresholds), or points
 * the alert runner detects fresh on 5m candles with these thresholds, for
 * any coin. Same shape as the chart's vPoint source.
 */
export interface ManualAlertVPointSource {
  mode: "stored" | "fresh";
  /** Fresh mode: % move from the last pivot that starts a sequence. */
  move: number;
  /** Fresh mode: % retrace from the extreme that confirms a pivot. */
  retrace: number;
}

/** One coin's fresh detector, resumable across checks. */
export interface ManualAlertVPointState {
  /** Thresholds the state was built with; a change restarts it. */
  key: string;
  mem: PredictorMemory;
  /** Latest detected point. */
  last?: { id: string; l: "T" | "B"; lvl: number; p: number; t: number };
  /** Open time (ms) of the last candle fed — incremental cursor. */
  t: number;
}

/**
 * One coin's largest moves away from its latest volatility point, resumable
 * across checks. A new point restarts it.
 */
export interface ManualAlertMoveState {
  /** Id of the point the moves are measured from. */
  id: string;
  /** Largest rise above the point's price since it formed, percent (≥ 0). */
  up: number;
  /** Largest drop below the point's price since it formed, percent (≥ 0). */
  down: number;
  /** Open time (ms) of the last 5m candle counted — incremental cursor. */
  t: number;
}

/**
 * The latest volatility point one coin's "new point" checks have seen, so
 * the next check can tell a new one from it.
 */
export interface ManualAlertSeenPoint {
  id: string;
  /** Pivot time, ms. */
  t: number;
  /** Where it was read from (`stored`, or the fresh thresholds); another source starts over. */
  key: string;
}

/** Everything the operator configures, persisted in `alerts.json`. */
export interface ManualAlertConfig {
  /** The operator's own indicator instances, each on a fixed timeframe. */
  indicators: FeatureIndicatorConfig[];
  /** Volatility point source; absent means the engine's stored points. */
  vp?: ManualAlertVPointSource;
  rules: ManualAlertRule[];
  /** Site address the rules were last saved from — the base of alert links. */
  origin?: string;
}

/** Runner memory persisted in `alerts-state.json`. */
export interface ManualAlertState {
  /** Indicator running states, `acc[paramsKey][symbol]`. */
  acc?: Record<string, Record<string, IndicatorAccumulator>>;
  /** Per rule: whether it held on the last check and when it last notified. */
  rules?: Record<string, { met: boolean; t?: number }>;
  /** Fresh volatility-point detectors, per symbol. */
  vp?: Record<string, ManualAlertVPointState>;
  /** Moves since the latest volatility point, per symbol. */
  mv?: Record<string, ManualAlertMoveState>;
  /** Latest volatility point seen by the "new point" checks, per symbol. */
  vn?: Record<string, ManualAlertSeenPoint>;
}

/** What a rule is evaluated against at one moment. */
export interface ManualAlertSnapshot {
  price: number;
  ind: CoinIndicators | undefined;
  /**
   * Latest volatility point of the coin, when one is known. `up`/`down` are
   * its largest moves since it formed, present when a rule reads them.
   * `isNew` is present when a rule checks for a new point: true on the check
   * that first sees this point.
   */
  vPoint?: {
    l: "T" | "B";
    lvl: number;
    /** Price. */
    p?: number;
    /** Pivot time, ms. */
    t?: number;
    isNew?: boolean;
    up?: number;
    down?: number;
  };
  /** The latest closed candle per timeframe, present for the timeframes a rule reads. */
  candles?: Partial<Record<ManualAlertCandleTf, ManualAlertCandle>>;
}

/** One condition's result, with the words shown to the operator. */
export interface ManualAlertConditionResult {
  text: string;
  /** Undefined while the indicator has no reading yet (still warming up). */
  met: boolean | undefined;
  /** What the condition reads right now, in words ("4.60%", "level 61234.5"). */
  now?: string;
}

export interface ManualAlertEvaluation {
  met: boolean;
  parts: ManualAlertConditionResult[];
}

/** The suggested plan with every target resolved to a price. */
export interface ManualAlertResolvedPlan {
  dir: PositionDirection;
  tp?: number;
  sl?: number;
  expH?: number;
}

/** Latest check of one rule, kept in memory for the Alerts panel. */
export interface ManualAlertRuleStatus {
  /** When the rule was last checked, ms. */
  t: number;
  price?: number;
  evaluation?: ManualAlertEvaluation;
  plan?: ManualAlertResolvedPlan;
  /** When it last notified, ms. */
  firedAt?: number;
  /** Why the rule could not be checked (no candles, coin unknown…). */
  error?: string;
}
