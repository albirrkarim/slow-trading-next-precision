/**
 * The chart's measure tool: what lies between two points on a price chart —
 * the price change, its percent of the first price, and the bars and time
 * in between. Visual only; nothing is stored. Pure.
 */
import tradePlan from "./trade-plan";

/** A point on the chart: time in ms, price in quote currency. */
export interface MeasurePoint {
  t: number;
  price: number;
}

export interface Measurement {
  /** Second price minus first price. */
  change: number;
  /** `change` as a percent of the first price. */
  pct: number;
  /** Whole bars from the first point to the second; negative when the second is earlier. */
  bars: number;
  /** Time from the first point to the second, ms; negative when the second is earlier. */
  spanMs: number;
}

/** Everything between `from` and `to`, on a chart of `stepMs` bars. */
function measure(from: MeasurePoint, to: MeasurePoint, stepMs: number): Measurement {
  const change = to.price - from.price;
  return {
    bars: stepMs > 0 ? Math.round((to.t - from.t) / stepMs) : 0,
    change,
    pct: from.price > 0 ? (change / from.price) * 100 : 0,
    spanMs: to.t - from.t,
  };
}

/** "+1.23 (+1.75%)" and "42 bars · 3h 30m", with the price in the chart's format. */
function describe(measurement: Measurement, formatPrice: (price: number) => string): [string, string] {
  const sign = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "");
  // Time reads forward; only a measurement drawn backwards gets a minus.
  const back = (value: number) => (value < 0 ? "−" : "");
  const { bars, change, pct, spanMs } = measurement;
  const barText = `${back(bars)}${Math.abs(bars)} bar${Math.abs(bars) === 1 ? "" : "s"}`;
  return [
    `${sign(change)}${formatPrice(Math.abs(change))} (${sign(pct)}${Math.abs(pct).toFixed(2)}%)`,
    `${barText} · ${back(spanMs)}${tradePlan.formatSpan(Math.abs(spanMs))}`,
  ];
}

/** The part of a measurement a pointer can grab: either end, or the whole box. */
export type MeasurePart = "a" | "b" | "body";

/**
 * A measurement's ends after dragging `part` from `from` to `to`, applied
 * to the ends as they were at grab time. Time moves by whole bars.
 */
function drag(
  origin: { a: MeasurePoint; b: MeasurePoint },
  part: MeasurePart,
  from: MeasurePoint,
  to: MeasurePoint,
  stepMs: number,
): { a: MeasurePoint; b: MeasurePoint } {
  const dt = stepMs > 0 ? Math.round((to.t - from.t) / stepMs) * stepMs : 0;
  const dPrice = to.price - from.price;
  const moved = (point: MeasurePoint) => ({ price: Math.max(Number.EPSILON, point.price + dPrice), t: point.t + dt });
  return {
    a: part === "b" ? origin.a : moved(origin.a),
    b: part === "a" ? origin.b : moved(origin.b),
  };
}

const chartMeasure = { describe, drag, measure } as const;

export default chartMeasure;
