import numericFilter from "@/lib/system/utils/numeric-filter";
import type { NumericFilterOperator } from "@/lib/system/utils/numeric-filter";

import { getHeatRatio } from "./format";

/** Minimal trade shape the filter condition readers rely on. */
export interface FilterableTrade {
  account: string;
  closed?: { t?: number; vPoint?: { lvl?: number } };
  exposure?: { marginUsdt?: number };
  opened: { t: number; vPoint?: { lvl?: number } };
  /** `"manual"` for a position the operator opened from /live. */
  origin?: "manual";
  pnl?: { netPct?: number; netUsdt?: number; maxDownUsdt?: number };
  /** Entry-feature snapshot — read by the copy-features action only. */
  strategy?: { entry?: { feature?: unknown } };
}

export type TradeMetric =
  | "entryLevel"
  | "exitLevel"
  | "holdDays"
  | "marginUsdt"
  | "pnlPct"
  | "pnlUsdt"
  | "heatRatio";

export type TradeOperator = NumericFilterOperator;

/** Numeric trade metrics a filter condition can evaluate. */
export const TRADE_METRICS: Record<
  TradeMetric,
  { label: string; read: (trade: FilterableTrade) => number | undefined }
> = {
  entryLevel: {
    label: "Entry level",
    read: (trade) => {
      const lvl = trade.opened.vPoint?.lvl;
      return typeof lvl === "number" && Number.isFinite(lvl)
        ? Math.abs(lvl)
        : undefined;
    },
  },
  exitLevel: {
    label: "Exit level",
    read: (trade) => {
      const lvl = trade.closed?.vPoint?.lvl;
      return typeof lvl === "number" && Number.isFinite(lvl)
        ? Math.abs(lvl)
        : undefined;
    },
  },
  holdDays: {
    label: "Hold days",
    read: (trade) => {
      const closedT = trade.closed?.t;
      return typeof closedT === "number" && Number.isFinite(closedT)
        ? (closedT - trade.opened.t) / 86_400_000
        : undefined;
    },
  },
  marginUsdt: {
    label: "Margin USDT",
    read: (trade) => {
      const margin = trade.exposure?.marginUsdt;
      return typeof margin === "number" && Number.isFinite(margin)
        ? margin
        : undefined;
    },
  },
  pnlPct: {
    label: "PnL %",
    read: (trade) => {
      const pct = trade.pnl?.netPct;
      return typeof pct === "number" && Number.isFinite(pct)
        ? pct
        : undefined;
    },
  },
  pnlUsdt: {
    label: "PnL USD",
    read: (trade) => {
      const pnl = trade.pnl?.netUsdt;
      return typeof pnl === "number" && Number.isFinite(pnl)
        ? pnl
        : undefined;
    },
  },
  heatRatio: {
    label: "R (PnL / Max Down)",
    read: getHeatRatio,
  },
};

/** Comparison operators for the filter condition. */
export const TRADE_OPERATORS = numericFilter.operators;

interface StoredTradeFilters {
  account?: string;
  /** Legacy `exitLevel >` bound — migrated into metric/operator on read. */
  exitLevel?: string;
  from?: string;
  metric?: string;
  operator?: string;
  /** "manual" or "auto"; absent matches both. */
  origin?: string;
  to?: string;
  value?: string;
}

/** Reads the last used filter values; `{}` when storage is unavailable. */
export function readStoredFilters(storageKey: string): StoredTradeFilters {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed: unknown = raw ? JSON.parse(raw) : undefined;
    const stored =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as StoredTradeFilters)
        : {};
    // Migrate the legacy single-purpose `exitLevel >` bound.
    if (stored.exitLevel !== undefined && stored.metric === undefined) {
      return {
        ...stored,
        metric: "exitLevel",
        operator: "gt",
        value: stored.exitLevel,
      };
    }
    return stored;
  } catch {
    // Local storage can be unavailable in private or restricted contexts.
    return {};
  }
}

/** Persists the current filter values; removes the key once all are empty. */
export function writeStoredFilters(
  storageKey: string,
  filters: StoredTradeFilters,
): void {
  if (typeof window === "undefined") return;
  try {
    if (filters.account || filters.from || filters.origin || filters.to || filters.value) {
      window.localStorage.setItem(storageKey, JSON.stringify(filters));
    } else {
      window.localStorage.removeItem(storageKey);
    }
  } catch {
    // Local storage can be unavailable in private or restricted contexts.
  }
}

export interface TradeFilters {
  /** Account slug; undefined matches every account. */
  account?: string;
  /** Inclusive entry-time lower bound; undefined matches from the start. */
  fromMs?: number;
  /** Trade metric evaluated by `TRADE_METRICS`. */
  metric?: TradeMetric;
  /** Comparison applied between the metric value and `value`. */
  operator?: TradeOperator;
  /** Who opened the trade: the operator from /live, or the engine; undefined matches both. */
  origin?: "manual" | "auto";
  /** Inclusive entry-time upper bound; undefined matches to the end. */
  toMs?: number;
  /** Right-hand side of the metric comparison. */
  value?: number;
}

/**
 * Filters trades by account slug, who opened them, entry-time bounds, and one composable
 * metric condition (`metric operator value`, e.g. `entryLevel < 1` keeps
 * level-0 entries). All set filters apply with AND semantics; unset filters
 * match everything. A trade whose metric reads `undefined` never satisfies
 * an active condition.
 */
export function filterTradeHistory<T extends FilterableTrade>(
  history: T[],
  filters: TradeFilters,
): T[] {
  const { account, fromMs, metric, operator, origin, toMs, value } = filters;
  const read = metric ? TRADE_METRICS[metric]?.read : undefined;
  const test = operator ? TRADE_OPERATORS[operator]?.test : undefined;
  const hasCondition =
    read !== undefined &&
    test !== undefined &&
    typeof value === "number" &&
    Number.isFinite(value);
  if (!account && !origin && !hasCondition && fromMs === undefined && toMs === undefined) {
    return history;
  }
  return history.filter((trade) => {
    if (account && trade.account !== account) return false;
    if (origin && (trade.origin === "manual") !== (origin === "manual")) return false;
    if (fromMs !== undefined && trade.opened.t < fromMs) return false;
    if (toMs !== undefined && trade.opened.t > toMs) return false;
    if (hasCondition) {
      const metricValue = read(trade);
      if (metricValue === undefined || !test(metricValue, value)) {
        return false;
      }
    }
    return true;
  });
}
