import type { PositionCloseReason, PositionDirection, PositionPlan } from "./types";

export interface PlanExitHit {
  reason: Extract<PositionCloseReason, "PLAN_TP" | "PLAN_SL" | "PLAN_TIMEOUT" | "PLAN_VPOINT" | "PLAN_TP_RETRACE">;
  /**
   * The plan level that was reached: a price for TP/SL, the ms deadline for
   * a timeout, the new point's pivot time (ms) for a volatility point.
   */
  level: number;
}

/**
 * Plan with only usable levels kept — prices and timeout must be finite
 * and positive. Undefined when nothing usable remains, so positions never
 * persist an empty `plan` object.
 */
function normalize(plan: PositionPlan | undefined): PositionPlan | undefined {
  if (!plan) return undefined;
  const usable = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  const next: PositionPlan = {};
  if (usable(plan.tp)) next.tp = plan.tp;
  if (usable(plan.sl)) next.sl = plan.sl;
  if (usable(plan.exp)) next.exp = plan.exp;
  if (usable(plan.vp)) next.vp = plan.vp;
  if (usable(plan.tpRetracePrice)) {
    next.tpRetracePrice = plan.tpRetracePrice;
    if (usable(plan.tpRetraceArmedAt)) next.tpRetraceArmedAt = plan.tpRetraceArmedAt;
  } else if (usable(plan.tpRetracePct) && plan.tpRetracePct < 100) {
    next.tpRetracePct = plan.tpRetracePct;
  }
  return Object.keys(next).length ? next : undefined;
}

/** Price `pct` percent from `entry` on the profit side: above it for LONG, below it for SHORT. */
function retraceLine(direction: PositionDirection, entry: number, pct: number): number {
  const line = entry * (1 + ((direction === "SHORT" ? -1 : 1) * pct) / 100);
  return Number(line.toPrecision(8));
}

/**
 * BOTH:PLAN_TP_RETRACE_PCT — the plan a position starts with: the entry
 * decision's plan with `tpRetracePct` turned into a retrace line that many
 * percent from the fill price on the profit side. The percent itself is
 * never stored; the line then waits to be passed like one set by hand.
 */
function atEntry({
  plan,
  direction,
  entry,
}: {
  plan: PositionPlan | undefined;
  direction: PositionDirection;
  /** The position's fill price. */
  entry: number;
}): PositionPlan | undefined {
  const levels = normalize(plan);
  if (!levels || levels.tpRetracePct === undefined) return levels;
  const { tpRetracePct, ...rest } = levels;
  if (!(entry > 0)) return Object.keys(rest).length ? rest : undefined;
  return { ...rest, tpRetracePrice: retraceLine(direction, entry, tpRetracePct) };
}

/**
 * BOTH:PLAN_TP_RETRACE — the plan with its take-profit retrace line armed
 * once the mark is past it on the profit side (LONG above, SHORT below);
 * the same plan object when nothing changes.
 */
function arm({
  plan,
  direction,
  price,
  t,
}: {
  plan: PositionPlan | undefined;
  direction: PositionDirection;
  price: number;
  t: number;
}): PositionPlan | undefined {
  const line = plan?.tpRetracePrice;
  if (!plan || line === undefined || plan.tpRetraceArmedAt !== undefined || !(price > 0)) return plan;
  const past = direction === "SHORT" ? price < line : price > line;
  return past ? { ...plan, tpRetraceArmedAt: t } : plan;
}

/**
 * First plan level reached, checked SL → TP → TP retrace → volatility point
 * → timeout so a mis-ordered plan never books a loss as a take profit. LONG:
 * mark ≤ sl / mark ≥ tp; SHORT mirrors it. An armed TP retrace line closes
 * at a mark back at it or worse (LONG ≤ line, SHORT ≥ line). The
 * volatility-point exit fires once the coin's latest point has a pivot time
 * after `vp`, whichever side it is on. The timeout fires once `t` reaches `exp`.
 */
function evaluate({
  plan,
  direction,
  price,
  t,
  latestVPointT,
}: {
  plan: PositionPlan | undefined;
  direction: PositionDirection;
  price: number;
  t: number;
  /** Pivot time (ms) of the coin's latest volatility point, when it has one. */
  latestVPointT?: number;
}): PlanExitHit | null {
  const levels = normalize(plan);
  if (!levels || !Number.isFinite(price) || price <= 0) return null;
  const isLong = direction !== "SHORT";
  if (levels.sl !== undefined && (isLong ? price <= levels.sl : price >= levels.sl)) {
    return { level: levels.sl, reason: "PLAN_SL" };
  }
  if (levels.tp !== undefined && (isLong ? price >= levels.tp : price <= levels.tp)) {
    return { level: levels.tp, reason: "PLAN_TP" };
  }
  if (
    levels.tpRetracePrice !== undefined &&
    levels.tpRetraceArmedAt !== undefined &&
    (isLong ? price <= levels.tpRetracePrice : price >= levels.tpRetracePrice)
  ) {
    return { level: levels.tpRetracePrice, reason: "PLAN_TP_RETRACE" };
  }
  if (
    levels.vp !== undefined &&
    typeof latestVPointT === "number" &&
    latestVPointT > levels.vp
  ) {
    return { level: latestVPointT, reason: "PLAN_VPOINT" };
  }
  if (levels.exp !== undefined && t >= levels.exp) {
    return { level: levels.exp, reason: "PLAN_TIMEOUT" };
  }
  return null;
}

/**
 * Why a plan cannot be set at `price` right now, or undefined when it can:
 * a take profit or stop loss on the wrong side of the price would close the
 * position on the next pass, and so would a timeout that has passed. An
 * entry's retrace-line percent must leave the line short of the take profit.
 */
function invalidReason({
  plan,
  direction,
  price,
  now,
}: {
  plan: PositionPlan | undefined;
  direction: PositionDirection;
  price: number;
  now: number;
}): string | undefined {
  const levels = normalize(plan);
  const up = direction !== "SHORT";
  // 0 means no automatic line.
  const pct = plan?.tpRetracePct || undefined;
  if (pct !== undefined && plan?.tpRetracePrice === undefined) {
    if (!(pct > 0 && pct < 100)) return "The TP retrace line percent must be above 0 and below 100.";
    const line = retraceLine(direction, price, pct);
    if (levels?.tp !== undefined && (up ? line >= levels.tp : line <= levels.tp)) {
      return `A TP retrace line ${pct}% from the entry (about ${line}) would sit at or beyond the take profit ${levels.tp}: the take profit would always close first.`;
    }
  }
  if (levels?.tp !== undefined && (up ? levels.tp <= price : levels.tp >= price)) {
    return `Take profit ${levels.tp} must be ${up ? "above" : "below"} the current price ${price}.`;
  }
  if (levels?.sl !== undefined && (up ? levels.sl >= price : levels.sl <= price)) {
    return `Stop loss ${levels.sl} must be ${up ? "below" : "above"} the current price ${price}.`;
  }
  if (levels?.exp !== undefined && levels.exp <= now) {
    return "The timeout is already in the past.";
  }
  return undefined;
}

const planExit = { arm, atEntry, evaluate, invalidReason, normalize, retraceLine } as const;

export default planExit;
