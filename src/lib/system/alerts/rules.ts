/**
 * Manual-alert rule logic: normalizing saved rules, evaluating conditions
 * against indicator readings, resolving the suggested plan, and describing
 * everything in plain words. Pure; no I/O.
 */
import indicators, {
  type CoinIndicators,
  type FeatureIndicatorConfig,
} from "@/lib/features/indicators";

import type {
  ManualAlertCandleTf,
  ManualAlertCondition,
  ManualAlertConfig,
  ManualAlertEvaluation,
  ManualAlertLevel,
  ManualAlertPlan,
  ManualAlertResolvedPlan,
  ManualAlertRule,
  ManualAlertSnapshot,
  ManualAlertTarget,
  ManualAlertVPointSource,
} from "./types";

const MAX_RULES = 50;
const MAX_CONDITIONS = 8;
const DEFAULT_COOLDOWN_M = 60;
/** Timeframes the candle checks offer, shortest first. */
const CANDLE_TFS: ManualAlertCandleTf[] = ["1m", "5m", "15m", "1h", "4h"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Base symbol from typed input (`sol`, `SOLUSDT`, `sol_usdt`). */
function normalizeSymbol(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/_?USDT$/, "");
}

/** Short random id for a new rule. */
function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function normalizeLevel(raw: Record<string, unknown>): ManualAlertLevel | undefined {
  if (typeof raw.ind !== "string" || !raw.ind) return undefined;
  const band = finite(raw.band);
  return { ind: raw.ind, ...(band ? { band } : {}) };
}

function normalizeCondition(raw: unknown): ManualAlertCondition | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.k === "trend" && typeof raw.ind === "string" && raw.ind) {
    return { ind: raw.ind, is: raw.is === "down" ? "down" : "up", k: "trend" };
  }
  if (raw.k === "price") {
    const level = normalizeLevel(raw);
    return level && { ...level, k: "price", op: raw.op === "below" ? "below" : "above" };
  }
  if (raw.k === "vpoint") {
    const min = finite(raw.min);
    if (min === undefined || min < 0) return undefined;
    return { k: "vpoint", min: Math.floor(min), ...(raw.side === "T" || raw.side === "B" ? { side: raw.side } : {}) };
  }
  if (raw.k === "vnew") {
    const min = finite(raw.min);
    return {
      k: "vnew",
      ...(min !== undefined && min >= 1 ? { min: Math.floor(min) } : {}),
      ...(raw.side === "T" || raw.side === "B" ? { side: raw.side } : {}),
    };
  }
  if (raw.k === "vmove") {
    const pct = finite(raw.pct);
    if (pct === undefined || pct < 0) return undefined;
    return { dir: raw.dir === "down" ? "down" : "up", k: "vmove", op: raw.op === "lte" ? "lte" : "gte", pct };
  }
  const tf = CANDLE_TFS.includes(raw.tf as ManualAlertCandleTf) ? (raw.tf as ManualAlertCandleTf) : "5m";
  if (raw.k === "candle") {
    const pct = finite(raw.pct);
    if (pct === undefined || pct <= 0) return undefined;
    return { dir: raw.dir === "up" || raw.dir === "down" ? raw.dir : "any", k: "candle", pct, tf };
  }
  if (raw.k === "volume") {
    const x = finite(raw.x);
    if (x === undefined || x <= 0) return undefined;
    return { k: "volume", tf, x };
  }
  return undefined;
}

function normalizeTarget(raw: unknown): ManualAlertTarget | undefined {
  if (!isRecord(raw)) return undefined;
  const pct = finite(raw.pct);
  if (pct !== undefined && pct > 0) return { pct };
  return normalizeLevel(raw);
}

function normalizePlan(raw: unknown): ManualAlertPlan | undefined {
  if (!isRecord(raw)) return undefined;
  const expH = finite(raw.expH);
  const tp = normalizeTarget(raw.tp);
  const sl = normalizeTarget(raw.sl);
  return {
    dir: raw.dir === "SHORT" ? "SHORT" : "LONG",
    ...(tp ? { tp } : {}),
    ...(sl ? { sl } : {}),
    ...(expH && expH > 0 ? { expH } : {}),
  };
}

function normalizeRule(raw: unknown): ManualAlertRule | undefined {
  if (!isRecord(raw)) return undefined;
  const symbol = normalizeSymbol(raw.symbol);
  if (!symbol) return undefined;
  const conditions = (Array.isArray(raw.if) ? raw.if : [])
    .map(normalizeCondition)
    .filter((item): item is ManualAlertCondition => Boolean(item))
    .slice(0, MAX_CONDITIONS);
  const cooldown = finite(raw.cooldownM);
  const plan = normalizePlan(raw.plan);
  return {
    cooldownM: cooldown !== undefined && cooldown >= 0 ? Math.floor(cooldown) : DEFAULT_COOLDOWN_M,
    id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 24) : newId(),
    if: conditions,
    name: (typeof raw.name === "string" ? raw.name.trim() : "").slice(0, 60) || `${symbol} alert`,
    on: raw.on !== false,
    ...(plan ? { plan } : {}),
    symbol,
    when: raw.when === "any" ? "any" : "all",
  };
}

/** A fresh-detection source with usable thresholds; undefined keeps the engine's stored points. */
function normalizeVPointSource(raw: unknown): ManualAlertVPointSource | undefined {
  if (!isRecord(raw) || raw.mode !== "fresh") return undefined;
  const move = finite(raw.move);
  const retrace = finite(raw.retrace);
  if (!move || move <= 0 || !retrace || retrace <= 0) return undefined;
  return { mode: "fresh", move, retrace };
}

/** Whether the rule reads the coin's latest volatility point. */
function usesVPoints(rule: ManualAlertRule): boolean {
  return rule.if.some((condition) => condition.k === "vpoint" || condition.k === "vmove" || condition.k === "vnew");
}

/** Whether the rule checks for a new volatility point. */
function usesNewPoints(rule: ManualAlertRule): boolean {
  return rule.if.some((condition) => condition.k === "vnew");
}

/** Whether the rule reads the moves since the latest volatility point. */
function usesMoves(rule: ManualAlertRule): boolean {
  return rule.if.some((condition) => condition.k === "vmove");
}

/** Timeframes whose latest closed candle the rule reads. */
function candleTfs(rule: ManualAlertRule): ManualAlertCandleTf[] {
  return [
    ...new Set(
      rule.if.flatMap((condition) => (condition.k === "candle" || condition.k === "volume" ? [condition.tf] : [])),
    ),
  ];
}

/** Saved config with malformed rules and indicators dropped. */
function normalize(raw: unknown): ManualAlertConfig {
  const input = isRecord(raw) ? raw : {};
  const seen = new Set<string>();
  const rules: ManualAlertRule[] = [];
  for (const item of Array.isArray(input.rules) ? input.rules : []) {
    const rule = normalizeRule(item);
    if (!rule || seen.has(rule.id) || rules.length >= MAX_RULES) continue;
    seen.add(rule.id);
    rules.push(rule);
  }
  const origin = typeof input.origin === "string" && /^https?:\/\/[^\s/]+$/.test(input.origin) ? input.origin : undefined;
  const vp = normalizeVPointSource(input.vp);
  return {
    // An absent list means "none yet", not the engine's default VWAP.
    indicators: Array.isArray(input.indicators) ? indicators.config.normalize(input.indicators) : [],
    ...(origin ? { origin } : {}),
    rules,
    ...(vp ? { vp } : {}),
  };
}

/** A fresh rule for a coin: on, all conditions, hourly cooldown, nothing to check yet. */
function create(symbol: string): ManualAlertRule {
  return {
    cooldownM: DEFAULT_COOLDOWN_M,
    id: newId(),
    if: [],
    name: `${normalizeSymbol(symbol)} alert`,
    on: true,
    symbol: normalizeSymbol(symbol),
    when: "all",
  };
}

/** The indicator instance a level or condition refers to. */
function instanceOf(list: FeatureIndicatorConfig[], id: string): FeatureIndicatorConfig | undefined {
  return list.find((item) => item.id === id && item.on !== false);
}

/** Price of an indicator level right now; undefined while it has no reading. */
function levelPrice(
  level: ManualAlertLevel,
  list: FeatureIndicatorConfig[],
  ind: CoinIndicators | undefined,
): number | undefined {
  const instance = instanceOf(list, level.ind);
  if (!instance) return undefined;
  if (instance.type === "ema") return ind?.ema?.[level.ind]?.v;
  if (instance.type === "supertrend") return ind?.supertrend?.[level.ind]?.l;
  const vwap = ind?.vwap?.[level.ind];
  if (vwap?.price === undefined) return undefined;
  if (!level.band) return vwap.price;
  return vwap.stdev === undefined ? undefined : vwap.price + level.band * vwap.stdev;
}

/** "EMA 1h · 200", "VWAP 5m · month +1σ" — an indicator level in words. */
function describeLevel(level: ManualAlertLevel, list: FeatureIndicatorConfig[]): string {
  const instance = list.find((item) => item.id === level.ind);
  const name = instance ? indicators.config.summary(instance) : `missing indicator "${level.ind}"`;
  if (!level.band) return name;
  return `${name} ${level.band > 0 ? "+" : "−"}${Math.abs(level.band)}σ`;
}

/** One condition in words, e.g. "price above EMA 1h · 200". */
function describeCondition(condition: ManualAlertCondition, list: FeatureIndicatorConfig[]): string {
  if (condition.k === "trend") return `${describeLevel({ ind: condition.ind }, list)} is ${condition.is}`;
  if (condition.k === "price") return `price ${condition.op} ${describeLevel(condition, list)}`;
  if (condition.k === "vmove") {
    const what = condition.dir === "up" ? "rise" : "drop";
    return `largest ${what} since the latest volatility point ${condition.op === "gte" ? "at least" : "at most"} ${condition.pct}%`;
  }
  if (condition.k === "candle") {
    const way = condition.dir === "up" ? "up " : condition.dir === "down" ? "down " : "";
    return `${condition.tf} candle body ${way}at least ${condition.pct}%`;
  }
  if (condition.k === "volume") {
    return `${condition.tf} candle volume at least ${condition.x}× the 20-candle average`;
  }
  const side = condition.side === "T" ? " top" : condition.side === "B" ? " bottom" : "";
  if (condition.k === "vnew") {
    return `new${side} volatility point formed${condition.min ? ` at level ${condition.min} or beyond` : ""}`;
  }
  return `latest${side} volatility point at level ${condition.min} or beyond`;
}

/** "11/30 04:15 UTC" — a time in a message, the same in every time zone. */
function utc(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)} ${iso.slice(11, 16)} UTC`;
}

/** "top, level 3" — the latest point's side and level in words. */
function describePoint(point: NonNullable<ManualAlertSnapshot["vPoint"]>): string {
  return `${point.l === "T" ? "top" : "bottom"}, level ${Math.abs(point.lvl)}`;
}

/** Whether one condition holds; undefined while its indicator has no reading. */
function conditionMet(
  condition: ManualAlertCondition,
  list: FeatureIndicatorConfig[],
  snapshot: ManualAlertSnapshot,
): boolean | undefined {
  if (condition.k === "trend") {
    const direction = instanceOf(list, condition.ind) && snapshot.ind?.supertrend?.[condition.ind]?.d;
    if (!direction) return undefined;
    return condition.is === "up" ? direction === 1 : direction === -1;
  }
  if (condition.k === "price") {
    const level = levelPrice(condition, list, snapshot.ind);
    if (level === undefined) return undefined;
    return condition.op === "above" ? snapshot.price > level : snapshot.price < level;
  }
  if (condition.k === "vmove") {
    const moved = snapshot.vPoint?.[condition.dir];
    if (moved === undefined) return undefined;
    return condition.op === "gte" ? moved >= condition.pct : moved <= condition.pct;
  }
  if (condition.k === "candle") {
    const body = snapshot.candles?.[condition.tf]?.body;
    if (body === undefined) return undefined;
    if (condition.dir === "up") return body >= condition.pct;
    if (condition.dir === "down") return body <= -condition.pct;
    return Math.abs(body) >= condition.pct;
  }
  if (condition.k === "volume") {
    const candle = snapshot.candles?.[condition.tf];
    if (!candle?.avgVol) return undefined;
    return candle.vol >= condition.x * candle.avgVol;
  }
  if (!snapshot.vPoint) return undefined;
  if (condition.k === "vnew") {
    // No reading while the runner has not compared the point with the one before it.
    if (snapshot.vPoint.isNew === undefined) return undefined;
    if (!snapshot.vPoint.isNew) return false;
  }
  if (condition.side && snapshot.vPoint.l !== condition.side) return false;
  return Math.abs(snapshot.vPoint.lvl) >= (condition.min ?? 0);
}

/** What a condition reads right now, in words; undefined without a reading. */
function reading(
  condition: ManualAlertCondition,
  list: FeatureIndicatorConfig[],
  snapshot: ManualAlertSnapshot,
): string | undefined {
  if (condition.k === "vmove") {
    const moved = snapshot.vPoint?.[condition.dir];
    return moved === undefined ? undefined : `${moved.toFixed(2)}%`;
  }
  if (condition.k === "price") {
    const level = levelPrice(condition, list, snapshot.ind);
    return level === undefined ? undefined : `level ${Number(level.toPrecision(6))}`;
  }
  if (condition.k === "vpoint") return snapshot.vPoint && describePoint(snapshot.vPoint);
  if (condition.k === "vnew") {
    const point = snapshot.vPoint;
    if (!point) return undefined;
    return [
      `latest point: ${describePoint(point)}`,
      point.p !== undefined && `price ${Number(point.p.toPrecision(6))}`,
      point.t !== undefined && utc(point.t),
    ]
      .filter(Boolean)
      .join(", ");
  }
  if (condition.k === "candle") {
    const body = snapshot.candles?.[condition.tf]?.body;
    return body === undefined ? undefined : `body ${body >= 0 ? "+" : "−"}${Math.abs(body).toFixed(2)}%`;
  }
  if (condition.k === "volume") {
    const candle = snapshot.candles?.[condition.tf];
    return candle?.avgVol ? `${(candle.vol / candle.avgVol).toFixed(1)}× average` : undefined;
  }
  return undefined;
}

/**
 * Evaluates a rule. A condition without a reading counts as not met, so a
 * rule never fires on missing data; a rule without conditions never fires.
 */
function evaluate(
  rule: ManualAlertRule,
  list: FeatureIndicatorConfig[],
  snapshot: ManualAlertSnapshot,
): ManualAlertEvaluation {
  const parts = rule.if.map((condition) => {
    const now = reading(condition, list, snapshot);
    return {
      met: conditionMet(condition, list, snapshot),
      ...(now ? { now } : {}),
      // A move's or candle's reading goes into the message too, to show the size;
      // a new point's, to say which point it is.
      text:
        describeCondition(condition, list) +
        (now && (condition.k === "vmove" || condition.k === "candle" || condition.k === "volume")
          ? ` (now ${now})`
          : now && condition.k === "vnew"
            ? ` (${now})`
            : ""),
    };
  });
  const held = parts.map((part) => part.met === true);
  const met = parts.length > 0 && (rule.when === "any" ? held.some(Boolean) : held.every(Boolean));
  return { met, parts };
}

/** A target as a price for a trade in `dir` from `price`; `kind` decides the side of a percent. */
function targetPrice(
  target: ManualAlertTarget | undefined,
  kind: "tp" | "sl",
  plan: ManualAlertPlan,
  list: FeatureIndicatorConfig[],
  snapshot: ManualAlertSnapshot,
): number | undefined {
  if (!target) return undefined;
  if ("pct" in target) {
    const favorable = plan.dir === "LONG" ? 1 : -1;
    return snapshot.price * (1 + ((kind === "tp" ? favorable : -favorable) * target.pct) / 100);
  }
  return levelPrice(target, list, snapshot.ind);
}

/**
 * The rule's suggested plan as prices. A target on the wrong side of the
 * price (a TP below a LONG's entry, say) is dropped rather than suggested.
 */
function resolvePlan(
  rule: ManualAlertRule,
  list: FeatureIndicatorConfig[],
  snapshot: ManualAlertSnapshot,
): ManualAlertResolvedPlan | undefined {
  const { plan } = rule;
  if (!plan) return undefined;
  const up = plan.dir === "LONG";
  const tp = targetPrice(plan.tp, "tp", plan, list, snapshot);
  const sl = targetPrice(plan.sl, "sl", plan, list, snapshot);
  return {
    dir: plan.dir,
    ...(plan.expH ? { expH: plan.expH } : {}),
    ...(sl !== undefined && (up ? sl < snapshot.price : sl > snapshot.price) ? { sl } : {}),
    ...(tp !== undefined && (up ? tp > snapshot.price : tp < snapshot.price) ? { tp } : {}),
  };
}

/**
 * Whether a rule should notify now: it holds, it did not hold on the
 * previous check (so one crossing sends one message), and its cooldown has
 * passed.
 */
function shouldNotify(params: {
  rule: ManualAlertRule;
  met: boolean;
  previous: { met: boolean; t?: number } | undefined;
  now: number;
}): boolean {
  if (!params.met || params.previous?.met) return false;
  const last = params.previous?.t;
  return last === undefined || params.now - last >= params.rule.cooldownM * 60_000;
}

/** Indicator ids a rule reads, through conditions and plan targets. */
function indicatorIds(rule: ManualAlertRule): string[] {
  const ids = rule.if.flatMap((condition) => ("ind" in condition ? [condition.ind] : []));
  for (const target of [rule.plan?.tp, rule.plan?.sl]) {
    if (target && "ind" in target) ids.push(target.ind);
  }
  return [...new Set(ids)];
}

const alertRules = {
  CANDLE_TFS,
  candleTfs,
  create,
  describe: { condition: describeCondition, level: describeLevel },
  evaluate,
  indicatorIds,
  levelPrice,
  normalize,
  normalizeSymbol,
  resolvePlan,
  shouldNotify,
  usesMoves,
  usesNewPoints,
  usesVPoints,
} as const;

export default alertRules;
