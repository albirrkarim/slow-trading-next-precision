/**
 * The operator's drawings on /live, per coin: trade plans (Long/Short) and
 * saved measurements. Visual only — nothing here reaches the engine.
 * Stored on the server in the `draw` section of `prod/layout.json` while signed in, in the
 * browser otherwise. Pure: parsing untrusted copies and merging two of them.
 */
import type { MeasurePoint } from "./chart-measure";
import tradePlan, { type TradePlan } from "./trade-plan";

/** A saved measurement: from point `a` to point `b`. */
export interface ChartMeasure {
  id: string;
  a: MeasurePoint;
  b: MeasurePoint;
}

export interface CoinDrawings {
  plans: TradePlan[];
  measures: ChartMeasure[];
}

/** Every coin's drawings, keyed by base symbol (`SOL`). */
export type LiveDrawings = Record<string, CoinDrawings>;

/** Drawings kept per coin and kind; older ones beyond it are dropped. */
const MAX_PER_KIND = 100;

const EMPTY: CoinDrawings = { measures: [], plans: [] };

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function point(raw: unknown): MeasurePoint | undefined {
  const value = raw as Partial<MeasurePoint> | undefined;
  return value && finite(value.t) && finite(value.price) && value.price > 0 ? { price: value.price, t: value.t } : undefined;
}

/** Measures parsed from untrusted input; malformed ones are dropped. */
function sanitizeMeasures(raw: unknown): ChartMeasure[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const a = point(item?.a);
    const b = point(item?.b);
    return typeof item?.id === "string" && item.id && a && b ? [{ a, b, id: item.id.slice(0, 32) }] : [];
  });
}

/** A drawn plan with only its stored fields: whatever the chart added to show it is dropped. */
function storedPlan(plan: TradePlan): TradePlan {
  return { end: plan.end, entry: plan.entry, id: plan.id, side: plan.side, sl: plan.sl, t: plan.t, tp: [...plan.tp] };
}

/** One coin's drawings from untrusted input. */
function normalizeCoin(raw: unknown): CoinDrawings {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    measures: sanitizeMeasures(input.measures).slice(-MAX_PER_KIND),
    plans: tradePlan.sanitize(input.plans).map(storedPlan).slice(-MAX_PER_KIND),
  };
}

/** Base symbol from a key (`sol`, `SOLUSDT` → `SOL`). */
function coinOf(key: string): string {
  return key.trim().toUpperCase().replace(/_?USDT$/, "");
}

function isEmpty(drawings: CoinDrawings): boolean {
  return drawings.plans.length === 0 && drawings.measures.length === 0;
}

/** Every coin's drawings from untrusted input; coins without any are left out. */
function normalize(raw: unknown): LiveDrawings {
  const result: LiveDrawings = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
  for (const [key, value] of Object.entries(raw)) {
    const coin = coinOf(key);
    const drawings = normalizeCoin(value);
    if (coin && !isEmpty(drawings)) result[coin] = drawings;
  }
  return result;
}

/**
 * The drawings the browser kept before they moved to the server: the old
 * `{ [coin]: TradePlan[] }` plans format, or the current per-coin format.
 */
function fromBrowser(raw: unknown): LiveDrawings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const shaped = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, Array.isArray(value) ? { plans: value } : value]),
  );
  return normalize(shaped);
}

/** `base` plus the drawings of `extra` it does not have yet (matched by id). */
function merge(base: CoinDrawings, extra: CoinDrawings): CoinDrawings {
  const plans = new Set(base.plans.map((plan) => plan.id));
  const measures = new Set(base.measures.map((measure) => measure.id));
  return {
    measures: [...base.measures, ...extra.measures.filter((measure) => !measures.has(measure.id))].slice(-MAX_PER_KIND),
    plans: [...base.plans, ...extra.plans.filter((plan) => !plans.has(plan.id))].slice(-MAX_PER_KIND),
  };
}

const liveDrawings = { EMPTY, coinOf, fromBrowser, isEmpty, merge, normalize, normalizeCoin } as const;

export default liveDrawings;
