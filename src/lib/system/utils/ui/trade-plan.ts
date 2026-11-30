/**
 * Visual-only trade plans drawn on a chart (TradingView "long/short
 * position" style): when entry may happen, the entry price, a take-profit
 * ladder, the stop loss, and a timeout. Nothing here places orders or feeds
 * the engine. Pure; no I/O.
 */
import planExit from "@/lib/system/trading/plan-exit";
import type { Position } from "@/lib/system/trading/types";

export type TradePlanSide = "LONG" | "SHORT";

/** One drawn plan. Times are ms, prices in quote currency. */
export interface TradePlan {
  id: string;
  side: TradePlanSide;
  /** Earliest entry time, ms — the box's left edge. */
  t: number;
  /** Timeout, ms — the box's right edge; the plan is void after it. */
  end: number;
  entry: number;
  sl: number;
  /** Take-profit ladder, TP1 first. */
  tp: number[];
  /**
   * A position's take-profit retrace line, a price: once the price has been
   * past it on the profit side, a move back to it closes the position.
   */
  retrace?: number;
  /** The retrace line has been passed and now closes on a move back to it. */
  retraceArmed?: boolean;
  /** Drawn from an open position or an armed entry: selectable but never draggable. */
  locked?: boolean;
  /** Trigger area of an armed (or about-to-be-armed) entry, as prices. */
  band?: { low: number; high: number };
  /** Short state shown before the side on the entry label, e.g. "ARMED". */
  tag?: string;
  /**
   * A position's plan being edited: TP, SL and the timeout move, while the
   * entry price, the start and the box as a whole stay where they are.
   */
  anchored?: boolean;
  /** No stop loss: its line, zone and label are not drawn. */
  noSl?: boolean;
  /** No timeout: the box runs to the newest candle and shows no time span. */
  noEnd?: boolean;
  /** Replaces the entry label's text (a position shows its account, size and PnL). */
  info?: string;
  /** Icon buttons drawn after the entry label. */
  actions?: TradePlanAction[];
  /**
   * The size behind the drawing (an open position or an armed entry). With
   * it, the TP and SL labels show the net USDT result of closing there.
   */
  size?: TradePlanSize;
}

/** What a drawing's money figures are computed from. */
export interface TradePlanSize {
  /** Coins held. */
  quantity: number;
  /** Price the result is measured from: the average entry. */
  entry: number;
  /** Entry fee already paid (or expected), USDT. */
  entryFeeUsdt: number;
  /** Exit fee as a fraction of the closing notional. */
  feeRate: number;
}

/**
 * An icon button on a drawing: show its details, drag its plan (TP, SL,
 * timeout), edit its rules, or close / cancel what it stands for.
 */
export type TradePlanAction = "info" | "drag" | "edit" | "close";

/** Part of a plan a pointer can grab. */
export type TradePlanHandle =
  | { kind: "entry" }
  | { kind: "sl" }
  | { kind: "tp"; index: number }
  | { kind: "retrace" }
  | { kind: "start" }
  | { kind: "end" }
  | { kind: "body" };

/** Pointer position in plan units (ms, price). */
export interface TradePlanPoint {
  t: number;
  price: number;
}

/** A new drawing's stop loss and take profit, percent from its entry. */
const DEFAULT_SL_PCT = 1;
const DEFAULT_TP_PCT = 4;
const DEFAULT_BARS = 24;

/** Short random id, unique enough for one browser's drawings. */
function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** +1 when price above entry is in the plan's favor, −1 otherwise. */
function sign(side: TradePlanSide): 1 | -1 {
  return side === "LONG" ? 1 : -1;
}

/**
 * New plan at `price`: one take profit 4% in favor, SL 1% against (4R), and
 * a timeout `DEFAULT_BARS` bars after `t`. More TPs can be added from its panel.
 */
function create({
  side,
  price,
  t,
  stepMs,
}: {
  side: TradePlanSide;
  price: number;
  t: number;
  stepMs: number;
}): TradePlan {
  const unit = (price * sign(side)) / 100;
  return {
    end: t + DEFAULT_BARS * stepMs,
    entry: price,
    id: newId(),
    side,
    sl: price - DEFAULT_SL_PCT * unit,
    t,
    tp: [price + DEFAULT_TP_PCT * unit],
  };
}

/** Signed move from entry to `price` in the plan's favor, percent. */
function pct(plan: TradePlan, price: number): number {
  return ((price - plan.entry) / plan.entry) * 100 * sign(plan.side);
}

/**
 * Net USDT result of closing the whole size at `price`: the price move on
 * the quantity, less the entry fee and the exit fee. Undefined for a
 * drawing without a size.
 */
function resultUsdt(plan: Pick<TradePlan, "side" | "size">, price: number): number | undefined {
  const { size } = plan;
  if (!size || !(size.quantity > 0)) return undefined;
  const gross = (price - size.entry) * size.quantity * sign(plan.side);
  return gross - size.entryFeeUsdt - price * size.quantity * size.feeRate;
}

/** Reward-to-risk of reaching `price`; undefined while the SL sits on the wrong side. */
function rr(plan: TradePlan, price: number): number | undefined {
  const risk = -pct(plan, plan.sl);
  return risk > 0 ? pct(plan, price) / risk : undefined;
}

/** Mirrors every level around the entry and swaps the side. */
function flip(plan: TradePlan): TradePlan {
  const mirror = (price: number) => 2 * plan.entry - price;
  return {
    ...plan,
    side: plan.side === "LONG" ? "SHORT" : "LONG",
    sl: mirror(plan.sl),
    tp: plan.tp.map(mirror),
  };
}

/** Appends a TP one rung beyond the last (same spacing as the previous rung). */
function addTp(plan: TradePlan): TradePlan {
  const last = plan.tp.at(-1) ?? plan.entry;
  const previous = plan.tp.at(-2) ?? plan.entry;
  const gap = last - previous || plan.entry - plan.sl;
  return { ...plan, tp: [...plan.tp, last + gap] };
}

/** Drops one TP, always keeping at least one. */
function removeTp(plan: TradePlan, index: number): TradePlan {
  if (plan.tp.length <= 1) return plan;
  return { ...plan, tp: plan.tp.filter((_, i) => i !== index) };
}

/**
 * Plan after dragging `handle` from `from` to `to`, applied to the plan as
 * it was at grab time so repeated moves never accumulate rounding. Time
 * moves are snapped to whole bars and the box keeps at least one bar.
 */
function drag(
  origin: TradePlan,
  handle: TradePlanHandle,
  from: TradePlanPoint,
  to: TradePlanPoint,
  stepMs: number,
): TradePlan {
  const dPrice = to.price - from.price;
  const dt = Math.round((to.t - from.t) / stepMs) * stepMs;
  switch (handle.kind) {
    case "entry":
      return { ...origin, entry: origin.entry + dPrice };
    case "sl":
      return { ...origin, sl: origin.sl + dPrice };
    case "tp":
      return {
        ...origin,
        tp: origin.tp.map((price, i) => (i === handle.index ? price + dPrice : price)),
      };
    case "retrace":
      return { ...origin, retrace: (origin.retrace ?? origin.entry) + dPrice };
    case "start":
      return { ...origin, t: Math.min(origin.t + dt, origin.end - stepMs) };
    case "end":
      return { ...origin, end: Math.max(origin.end + dt, origin.t + stepMs) };
    default:
      // "body" — the whole box moves in time and price.
      return {
        ...origin,
        end: origin.end + dt,
        entry: origin.entry + dPrice,
        sl: origin.sl + dPrice,
        t: origin.t + dt,
        tp: origin.tp.map((price) => price + dPrice),
        ...(origin.retrace === undefined ? {} : { retrace: origin.retrace + dPrice }),
      };
  }
}

/** "45m", "6h", "2d 4h" — compact span for the timeout label. */
function formatSpan(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours) return rest ? `${hours}h ${rest}m` : `${hours}h`;
  return `${rest}m`;
}

/**
 * Read-only chart plan for a position's `strategy.plan`: entry at the fill,
 * box from the open to the timeout, else the close, else `now`. Undefined
 * unless the plan has both a TP and an SL price — or, with `partial`, drawn
 * for any position with whatever levels its plan has (none included), so an
 * open position always has a box to act on.
 */
function fromPosition(
  position: Pick<Position, "opened" | "strategy"> & Partial<Pick<Position, "account" | "direction" | "closed">>,
  now: number,
  options?: { partial?: boolean },
): TradePlan | undefined {
  const plan = position.strategy?.plan;
  const entry = position.opened.price;
  if (!(entry > 0)) return undefined;
  const complete = plan?.tp !== undefined && plan.sl !== undefined;
  if (!complete && !options?.partial) return undefined;
  const side = position.direction ?? ((plan?.tp ?? entry) >= entry ? "LONG" : "SHORT");
  const end = plan?.exp ?? position.closed?.t;
  return {
    end: end ?? now,
    entry,
    id: positionPlanId(position),
    locked: true,
    side,
    sl: plan?.sl ?? entry,
    t: position.opened.t,
    tp: plan?.tp === undefined ? [] : [plan.tp],
    ...(plan?.sl === undefined ? { noSl: true } : {}),
    ...(end === undefined ? { noEnd: true } : {}),
    ...(plan?.tpRetracePrice === undefined
      ? {}
      : { retrace: plan.tpRetracePrice, retraceArmed: plan.tpRetraceArmedAt !== undefined }),
  };
}

/** Id of the drawing that stands for a position: stable while it is open. */
function positionPlanId(position: Pick<Position, "opened"> & Partial<Pick<Position, "account" | "direction">>): string {
  return ["position", position.account, position.direction, position.opened.t].filter(Boolean).join(":");
}

/**
 * Read-only chart plan for an armed entry: the box is its entry window, the
 * band its trigger area. TP and SL fall back to the band's edges when the
 * entry has none, so the box always has a height.
 */
function fromPending(entry: {
  id: string;
  dir: TradePlanSide;
  entry: number;
  from: number;
  to: number;
  tp?: number;
  sl?: number;
  /** TP retrace line, percent from the fill price; drawn from the entry price. */
  tpRetracePct?: number;
  band: { low: number; high: number };
}): TradePlan {
  const up = entry.dir === "LONG";
  return {
    ...(entry.tpRetracePct ? { retrace: planExit.retraceLine(entry.dir, entry.entry, entry.tpRetracePct) } : {}),
    band: entry.band,
    end: entry.to,
    entry: entry.entry,
    id: `pending:${entry.id}`,
    locked: true,
    side: entry.dir,
    sl: entry.sl ?? (up ? entry.band.low : entry.band.high),
    t: entry.from,
    tag: "ARMED",
    tp: [entry.tp ?? (up ? entry.band.high : entry.band.low)],
  };
}

/**
 * Plan described by an alert link's query (`dir`, `entry`, optional `tp`,
 * `sl`, `expH`), starting at `now`. Missing targets fall back to the
 * defaults of a freshly drawn plan; undefined when the query holds no plan.
 */
function fromQuery(query: URLSearchParams, now: number): TradePlan | undefined {
  const dir = query.get("dir");
  const entry = Number(query.get("entry"));
  if ((dir !== "LONG" && dir !== "SHORT") || !(entry > 0)) return undefined;
  const hourMs = 3_600_000;
  const positive = (key: string) => {
    const value = Number(query.get(key));
    return query.has(key) && Number.isFinite(value) && value > 0 ? value : undefined;
  };
  const base = create({ price: entry, side: dir, stepMs: hourMs, t: Math.floor(now / 60_000) * 60_000 });
  const tp = positive("tp");
  const expH = positive("expH");
  return {
    ...base,
    end: expH ? base.t + expH * hourMs : base.end,
    sl: positive("sl") ?? base.sl,
    tp: tp ? [tp] : base.tp,
  };
}

/** Plans parsed from untrusted storage; malformed entries are dropped. */
function sanitize(raw: unknown): TradePlan[] {
  if (!Array.isArray(raw)) return [];
  const finite = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);
  return raw.filter(
    (plan): plan is TradePlan =>
      typeof plan?.id === "string" &&
      (plan.side === "LONG" || plan.side === "SHORT") &&
      finite(plan.t) &&
      finite(plan.end) &&
      finite(plan.entry) &&
      plan.entry > 0 &&
      finite(plan.sl) &&
      Array.isArray(plan.tp) &&
      plan.tp.length > 0 &&
      plan.tp.every(finite),
  );
}

const tradePlan = {
  addTp,
  create,
  drag,
  flip,
  formatSpan,
  fromPending,
  fromPosition,
  fromQuery,
  pct,
  positionPlanId,
  removeTp,
  resultUsdt,
  rr,
  sanitize,
} as const;

export default tradePlan;
