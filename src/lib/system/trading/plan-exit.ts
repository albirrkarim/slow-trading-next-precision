import type { VolatilityPoint } from "../types";

import type { PlanCoinRule, PositionCloseReason, PositionDirection, PositionPlan } from "./types";

export interface PlanExitHit {
  reason: Extract<
    PositionCloseReason,
    "PLAN_TP" | "PLAN_SL" | "PLAN_TIMEOUT" | "PLAN_VPOINT" | "PLAN_TP_RETRACE" | "PLAN_COIN"
  >;
  /**
   * The plan level that was reached: a price for TP/SL, the ms deadline for
   * a timeout, the new point's pivot time (ms) for a volatility point, and
   * for a coin rule the point's pivot time (`vnew`) or its move in percent
   * (`vmove`).
   */
  level: number;
  /** What held, in words, for a coin rule: "BTC rose 2.5% from its latest volatility point". */
  note?: string;
}

/**
 * A tracked coin's volatility points, oldest first; undefined for a coin the
 * engine does not track.
 */
export type CoinPoints = (symbol: string) => VolatilityPoint[] | undefined;

/** Coin rules kept on one plan. */
const MAX_COIN_RULES = 8;
const SYMBOL = /^[A-Z0-9]{1,20}$/;

function positiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Coin rules cleaned to their stored form: upper-case symbol, positive
 * thresholds, a whole level of 1 or more. A rule that cannot hold (unknown
 * kind, a `vmove` without a threshold) is dropped; undefined when none is left.
 */
function normalizeCoins(raw: unknown): PlanCoinRule[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rules: PlanCoinRule[] = [];
  for (const item of raw) {
    const rule = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const s = String(rule.s ?? "").trim().toUpperCase().replace(/_?USDT$/, "");
    if (!SYMBOL.test(s)) continue;
    if (rule.k === "vmove") {
      const up = positiveNumber(rule.up) ? rule.up : undefined;
      const down = positiveNumber(rule.down) ? rule.down : undefined;
      if (up === undefined && down === undefined) continue;
      rules.push({ k: "vmove", s, ...(up === undefined ? {} : { up }), ...(down === undefined ? {} : { down }) });
    } else if (rule.k === "vnew") {
      const min = positiveNumber(rule.min) ? Math.floor(rule.min) : 0;
      rules.push({
        k: "vnew",
        s,
        ...(rule.side === "T" || rule.side === "B" ? { side: rule.side } : {}),
        ...(min >= 1 ? { min } : {}),
        ...(positiveNumber(rule.after) ? { after: rule.after } : {}),
      });
    }
    if (rules.length >= MAX_COIN_RULES) break;
  }
  return rules.length > 0 ? rules : undefined;
}

/** A rule without its `after` marker: what the operator chose. */
function coinRuleKey(rule: PlanCoinRule): string {
  return rule.k === "vmove"
    ? `vmove|${rule.s}|${rule.up ?? ""}|${rule.down ?? ""}`
    : `vnew|${rule.s}|${rule.side ?? ""}|${rule.min ?? ""}`;
}

/** "BTC rises 3% or drops 2% from its latest volatility point" / "BTC prints a new bottom at level 3 or beyond". */
function describeCoin(rule: PlanCoinRule): string {
  if (rule.k === "vmove") {
    const parts = [rule.up !== undefined && `rises ${rule.up}%`, rule.down !== undefined && `drops ${rule.down}%`].filter(Boolean);
    return `${rule.s} ${parts.join(" or ")} from its latest volatility point`;
  }
  const side = rule.side === "T" ? "top" : rule.side === "B" ? "bottom" : "volatility point";
  return `${rule.s} prints a new ${side}${rule.min ? ` at level ${rule.min} or beyond` : ""}`;
}

/**
 * BOTH:PLAN_COIN_EXIT — coin rules ready to be saved: a `vnew` rule gets its
 * `after` marker, the pivot time of the coin's latest point now (1 when it
 * has none), so only a later point counts. A rule that was already on the
 * plan keeps its marker. A pivot is stamped with its extreme's time, so the
 * marker is the latest existing pivot, not the time of saving.
 */
function stampCoins(params: {
  rules: PlanCoinRule[] | undefined;
  /** The plan's rules until now. */
  existing?: PlanCoinRule[];
  points: CoinPoints;
}): PlanCoinRule[] | undefined {
  const rules = normalizeCoins(params.rules);
  if (!rules) return undefined;
  const kept = new Map((normalizeCoins(params.existing) ?? []).map((rule) => [coinRuleKey(rule), rule]));
  return rules.map((rule) => {
    if (rule.k !== "vnew") return rule;
    const before = kept.get(coinRuleKey(rule));
    // A marker sent with the request is ignored: the engine alone decides what counts as new.
    const after = (before?.k === "vnew" ? before.after : undefined) ?? params.points(rule.s)?.at(-1)?.t ?? 1;
    return { ...rule, after };
  });
}

/** What holds for one coin rule right now, or undefined. */
function coinHit(rule: PlanCoinRule, points: VolatilityPoint[] | undefined): Pick<PlanExitHit, "level" | "note"> | undefined {
  if (!points || points.length === 0) return undefined;
  if (rule.k === "vmove") {
    const latest = points[points.length - 1];
    const up = latest.maxUpPct ?? 0;
    const down = latest.maxDownPct ?? 0;
    if (rule.up !== undefined && up >= rule.up) {
      return { level: up, note: `${rule.s} rose ${up.toFixed(2)}% from its latest volatility point (limit ${rule.up}%)` };
    }
    if (rule.down !== undefined && down >= rule.down) {
      return { level: down, note: `${rule.s} dropped ${down.toFixed(2)}% from its latest volatility point (limit ${rule.down}%)` };
    }
    return undefined;
  }
  // Without a marker the rule was never saved through the engine: it cannot tell new from old.
  if (rule.after === undefined) return undefined;
  const after = rule.after;
  const fresh = points.find(
    (point) =>
      point.t > after &&
      (!rule.side || point.l === rule.side) &&
      Math.abs(Number(point.lvl) || 0) >= (rule.min ?? 0),
  );
  return fresh
    ? { level: fresh.t, note: `${rule.s} printed a new ${fresh.l === "T" ? "top" : "bottom"}, level ${fresh.lvl}` }
    : undefined;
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
  const coins = normalizeCoins(plan.coins);
  if (coins) next.coins = coins;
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
 * → coin rules → timeout so a mis-ordered plan never books a loss as a take
 * profit. LONG: mark ≤ sl / mark ≥ tp; SHORT mirrors it. An armed TP retrace
 * line closes at a mark back at it or worse (LONG ≤ line, SHORT ≥ line). The
 * volatility-point exit fires once the coin's latest point has a pivot time
 * after `vp`, whichever side it is on. A coin rule fires on a tracked coin's
 * points (`coinPoints`); without them the rules are skipped. The timeout
 * fires once `t` reaches `exp`.
 */
function evaluate({
  plan,
  direction,
  price,
  t,
  latestVPointT,
  coinPoints,
}: {
  plan: PositionPlan | undefined;
  direction: PositionDirection;
  price: number;
  t: number;
  /** Pivot time (ms) of the coin's latest volatility point, when it has one. */
  latestVPointT?: number;
  /** The engine's points per tracked coin, for the plan's coin rules. */
  coinPoints?: CoinPoints;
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
  // BOTH:PLAN_COIN_EXIT — the first coin rule that holds closes the position.
  if (levels.coins && coinPoints) {
    for (const rule of levels.coins) {
      const hit = coinHit(rule, coinPoints(rule.s));
      if (hit) return { ...hit, reason: "PLAN_COIN" };
    }
  }
  if (levels.exp !== undefined && t >= levels.exp) {
    return { level: levels.exp, reason: "PLAN_TIMEOUT" };
  }
  return null;
}

/**
 * Why a plan cannot be set at `price` right now, or undefined when it can:
 * a take profit or stop loss on the wrong side of the price would close the
 * position on the next pass, and so would a timeout that has passed or a
 * coin move rule that already holds. An entry's retrace-line percent must
 * leave the line short of the take profit, and a coin rule needs a coin the
 * engine tracks.
 */
function invalidReason({
  plan,
  direction,
  price,
  now,
  coinPoints,
}: {
  plan: PositionPlan | undefined;
  direction: PositionDirection;
  price: number;
  now: number;
  /** The engine's points per tracked coin; given, the plan's coin rules are checked too. */
  coinPoints?: CoinPoints;
}): string | undefined {
  const levels = normalize(plan);
  const up = direction !== "SHORT";
  if (coinPoints) {
    for (const rule of levels?.coins ?? []) {
      const points = coinPoints(rule.s);
      if (!points) return `${rule.s} is not tracked by the engine: add it to the coin list in Settings → Management first.`;
      // A move rule that already holds would close the position on the next check.
      const hit = rule.k === "vmove" ? coinHit(rule, points) : undefined;
      if (hit) return `Already true: ${hit.note}. Raise the limit or remove the rule.`;
    }
  }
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

const planExit = {
  arm,
  atEntry,
  coins: { describe: describeCoin, key: coinRuleKey, normalize: normalizeCoins, stamp: stampCoins },
  evaluate,
  invalidReason,
  normalize,
  retraceLine,
} as const;

export default planExit;
