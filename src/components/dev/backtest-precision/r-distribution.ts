import { getHeatRatio } from "@/components/reports/TradesTableSection/format";
import type { Position } from "@/lib/system/trading";

/** Bucket width in R. */
export const R_BUCKET_WIDTH = 0.5;
/**
 * Axis bounds. R never drops below −1 (a trade's max down includes its
 * final PnL), so the lowest bucket starts there; values at or above
 * `R_MAX` fold into one open bucket.
 */
const R_MIN = -1;
const R_MAX = 5;

export interface RBucket {
  label: string;
  /** Bucket lower bound (−Infinity / +Infinity for the edge and ∞ buckets). */
  from: number;
  count: number;
  /** Sign of the bucket for coloring: −1 loss, 1 profit. */
  sign: 1 | -1;
}

export interface RDistribution {
  buckets: RBucket[];
  /** Closed trades with an R reading. */
  trades: number;
  /** Mean / median over finite readings; ∞ trades excluded. */
  meanR?: number;
  medianR?: number;
  /** Winners that never dipped (R = ∞). */
  noDip: number;
}

/** "−1.0", "+0.5" */
function signed(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)}`;
}

/**
 * Distribution of the trade-history R (`pnl.netUsdt / |pnl.maxDownUsdt|`)
 * over closed positions: 0.5R buckets from −1R to +5R, one open bucket
 * above, and a separate ∞ bucket for winners that never dipped.
 */
function compute(positions: Position[]): RDistribution {
  const values = positions
    .filter((position) => position.closed)
    .map(getHeatRatio)
    .filter((value): value is number => value !== undefined);

  const steps = Math.round((R_MAX - R_MIN) / R_BUCKET_WIDTH);
  const buckets: RBucket[] = [
    ...Array.from({ length: steps }, (_, i) => {
      const from = R_MIN + i * R_BUCKET_WIDTH;
      return { count: 0, from, label: `${signed(from)}…${signed(from + R_BUCKET_WIDTH)}`, sign: (from < 0 ? -1 : 1) as 1 | -1 };
    }),
    { count: 0, from: R_MAX, label: `≥ ${signed(R_MAX)}`, sign: 1 },
    { count: 0, from: Infinity, label: "∞", sign: 1 },
  ];

  const finite: number[] = [];
  for (const value of values) {
    if (value === Infinity) {
      buckets[buckets.length - 1].count += 1;
      continue;
    }
    finite.push(value);
    // Rounding can put a full stop-out a hair under −1; it joins the first bucket.
    const index =
      value >= R_MAX ? buckets.length - 2 : Math.max(0, Math.floor((value - R_MIN) / R_BUCKET_WIDTH));
    buckets[index].count += 1;
  }

  finite.sort((a, b) => a - b);
  const mid = Math.floor(finite.length / 2);
  return {
    buckets,
    meanR: finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : undefined,
    medianR: finite.length
      ? finite.length % 2
        ? finite[mid]
        : (finite[mid - 1] + finite[mid]) / 2
      : undefined,
    noDip: buckets[buckets.length - 1].count,
    trades: values.length,
  };
}

const rDistribution = { compute } as const;

export default rDistribution;
