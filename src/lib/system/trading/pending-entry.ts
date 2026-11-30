/**
 * Pending entries — manual positions the operator arms on /live to open
 * later: when the time is inside the drawn window and the price is inside
 * the trigger band around the entry price. Each one fires at most once, in
 * the mode it was armed in, and ends as filled, refused, expired or
 * cancelled. Pure logic; storage and the every-minute check live elsewhere.
 */
import type { RuntimeAccountTradingConfig, RuntimeMode } from "../runtime";

import type { ManualPositionRequest } from "./manual-position";
import planExit from "./plan-exit";
import reserve from "./reserve";
import type { PlanCoinRule, PositionDirection } from "./types";

// PROD:PENDING_ENTRY

export type PendingEntryStatus = "waiting" | "filled" | "refused" | "expired" | "cancelled";

/** One armed entry, persisted in `pending-entries.json`. */
export interface PendingEntry {
  id: string;
  /** Armed at, ms. */
  t: number;
  /** Mode it was armed in; it never opens in the other mode. */
  mode: RuntimeMode;
  account: string;
  /** Base symbol, e.g. `SOL`. */
  symbol: string;
  dir: PositionDirection;
  marginUsdt: number;
  leverage: number;
  /** Trigger price drawn on the chart. */
  entry: number;
  /**
   * How far the price may sit on the profit side of `entry` and still
   * trigger, percent. The profit side is where a position opened at `entry`
   * would be winning: above it for LONG, below it for SHORT.
   */
  favorPct: number;
  /** Same on the adverse side: below `entry` for LONG, above it for SHORT. */
  adversePct: number;
  /** Entry window, ms: it may trigger from `from` until `to`, then expires. */
  from: number;
  to: number;
  tp?: number;
  sl?: number;
  /** The opened position's timeout, ms; absent for none. */
  exp?: number;
  /** Close the opened position on the next volatility point. */
  vp?: boolean;
  /** The opened position's TP retrace line, percent of price from its fill price. */
  tpRetracePct?: number;
  /** The opened position's coin rules; "new" counts from the moment it opens. */
  coins?: PlanCoinRule[];
  trading: RuntimeAccountTradingConfig;
  notes?: string;
  status: PendingEntryStatus;
  /** Why it ended, in words; absent while waiting. */
  msg?: string;
  /** When it ended, ms. */
  doneAt?: number;
  /** Fill price when it opened a position. */
  fill?: number;
}

/** What the operator sends to arm an entry. */
export type PendingEntryInput = Omit<PendingEntry, "id" | "t" | "mode" | "status" | "msg" | "doneAt" | "fill">;

const MAX_BAND_PCT = 10;
/** Ended entries kept for the /live history, newest first. */
const KEEP_ENDED = 30;

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Price range that triggers the entry: `entry` widened by the profit-side
 * and adverse-side tolerances, as absolute prices.
 */
function band(entry: Pick<PendingEntry, "adversePct" | "dir" | "entry" | "favorPct">): { low: number; high: number } {
  const up = entry.dir === "LONG" ? entry.favorPct : entry.adversePct;
  const down = entry.dir === "LONG" ? entry.adversePct : entry.favorPct;
  return { high: entry.entry * (1 + up / 100), low: entry.entry * (1 - down / 100) };
}

/**
 * Why an arm request is unusable, or undefined when it can be armed.
 * `tracked` is the engine's coin list: given, a coin rule on another coin is
 * refused now instead of when the entry triggers.
 */
function invalidReason(input: PendingEntryInput, now: number, tracked?: string[]): string | undefined {
  if (!input.symbol) return "Symbol is required.";
  if (input.dir !== "LONG" && input.dir !== "SHORT") return "Direction must be LONG or SHORT.";
  if (!(input.entry > 0)) return "The entry price must be positive.";
  const minimum = reserve.constants.minimalUsdtToTrade;
  if (!(input.marginUsdt >= minimum)) return `Margin must be at least ${minimum} USDT.`;
  if (!(input.leverage >= 1) || input.leverage > 125) return "Leverage must be between 1 and 125.";
  for (const [name, value] of [["Profit-side", input.favorPct], ["Adverse-side", input.adversePct]] as const) {
    if (!(value >= 0) || value > MAX_BAND_PCT) return `${name} tolerance must be between 0 and ${MAX_BAND_PCT}%.`;
  }
  if (input.favorPct + input.adversePct <= 0) {
    return "Give at least one tolerance above 0: the price is checked once a minute and would never land exactly on the entry.";
  }
  if (!(input.to > input.from)) return "The entry window must end after it starts.";
  if (input.to <= now) return "The entry window has already ended.";

  // TP and SL must stay outside the trigger band, or a fill inside it could
  // open a position that is already past its own exit.
  const range = band(input);
  const up = input.dir === "LONG";
  if (input.tp !== undefined && (up ? input.tp <= range.high : input.tp >= range.low)) {
    return `Take profit ${input.tp} must be ${up ? "above" : "below"} the trigger area (${range.low.toPrecision(6)}–${range.high.toPrecision(6)}).`;
  }
  if (input.sl !== undefined && (up ? input.sl >= range.low : input.sl <= range.high)) {
    return `Stop loss ${input.sl} must be ${up ? "below" : "above"} the trigger area (${range.low.toPrecision(6)}–${range.high.toPrecision(6)}).`;
  }
  if (input.exp !== undefined && input.exp <= input.from) return "The position timeout must be after the window starts.";
  const untracked = tracked && (input.coins ?? []).find((rule) => !tracked.includes(rule.s));
  if (untracked) return `${untracked.s} is not tracked by the engine: add it to the coin list in Settings → Management first.`;
  // 0 means no automatic line.
  if (input.tpRetracePct) {
    if (!(input.tpRetracePct > 0 && input.tpRetracePct < 100)) return "The TP retrace line percent must be above 0 and below 100.";
    // Measured from the fill price, which can be anywhere in the trigger
    // area: the line has to stay short of the take profit from its far end too.
    const line = planExit.retraceLine(input.dir, up ? range.high : range.low, input.tpRetracePct);
    if (input.tp !== undefined && (up ? line >= input.tp : line <= input.tp)) {
      return `A TP retrace line ${input.tpRetracePct}% from the entry could sit at or beyond the take profit ${input.tp}: the take profit would always close first.`;
    }
  }
  return undefined;
}

/** A new waiting entry from a validated request. */
function create(input: PendingEntryInput, mode: RuntimeMode, now: number): PendingEntry {
  const positive = (value: number | undefined) => finite(value) !== undefined && (value as number) > 0;
  const coins = planExit.coins.normalize(input.coins);
  return {
    account: input.account,
    adversePct: input.adversePct,
    dir: input.dir,
    entry: input.entry,
    favorPct: input.favorPct,
    from: input.from,
    id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    leverage: Math.floor(input.leverage),
    marginUsdt: input.marginUsdt,
    mode,
    status: "waiting",
    symbol: input.symbol,
    t: now,
    to: input.to,
    trading: input.trading,
    ...(positive(input.tp) ? { tp: input.tp } : {}),
    ...(positive(input.sl) ? { sl: input.sl } : {}),
    ...(positive(input.exp) ? { exp: input.exp } : {}),
    ...(input.vp ? { vp: true } : {}),
    ...(positive(input.tpRetracePct) ? { tpRetracePct: input.tpRetracePct } : {}),
    ...(coins ? { coins } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };
}

/** What one check decides for a waiting entry. */
export type PendingEntryVerdict =
  | { action: "wait" }
  | { action: "open" }
  | { action: "end"; status: Exclude<PendingEntryStatus, "waiting" | "filled">; msg: string };

/**
 * Decides what to do with a waiting entry right now. Order matters: an
 * entry armed in the other mode is cancelled before anything else, so a
 * sandbox entry can never fire in live.
 */
function evaluate(params: {
  entry: PendingEntry;
  now: number;
  /** Mode the engine runs in. */
  mode: RuntimeMode;
  /** Latest price; undefined when it could not be read this minute. */
  price: number | undefined;
}): PendingEntryVerdict {
  const { entry, mode, now, price } = params;
  if (entry.mode !== mode) {
    return {
      action: "end",
      msg: `Armed in ${entry.mode}, but the engine now runs in ${mode}. A pending entry only opens in the mode it was armed in.`,
      status: "cancelled",
    };
  }
  if (now > entry.to) {
    return { action: "end", msg: "The entry window ended before the price reached the trigger area.", status: "expired" };
  }
  if (now < entry.from || price === undefined) return { action: "wait" };
  const range = band(entry);
  return price >= range.low && price <= range.high ? { action: "open" } : { action: "wait" };
}

/** The engine request a triggered entry turns into. */
function toRequest(entry: PendingEntry): ManualPositionRequest {
  const notes = [`pending entry at ${entry.entry}`, entry.notes].filter(Boolean).join(" · ");
  return {
    accountSlug: entry.account,
    direction: entry.dir,
    exitOnNextVPoint: entry.vp,
    leverage: entry.leverage,
    marginUsdt: entry.marginUsdt,
    notes,
    plan: { coins: entry.coins, exp: entry.exp, sl: entry.sl, tp: entry.tp, tpRetracePct: entry.tpRetracePct },
    symbol: entry.symbol,
    trading: entry.trading,
  };
}

/** Every waiting entry, plus the most recently ended ones. */
function prune(entries: PendingEntry[]): PendingEntry[] {
  const waiting = entries.filter((entry) => entry.status === "waiting");
  const ended = entries
    .filter((entry) => entry.status !== "waiting")
    .sort((left, right) => (right.doneAt ?? 0) - (left.doneAt ?? 0))
    .slice(0, KEEP_ENDED);
  return [...waiting, ...ended];
}

const pendingEntry = { band, create, evaluate, invalidReason, prune, toRequest } as const;

export default pendingEntry;
