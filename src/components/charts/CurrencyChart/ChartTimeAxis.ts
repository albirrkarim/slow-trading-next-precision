/**
 * Chart time (ms) ↔ pane x for drawings on a lightweight-charts pane, also
 * between two candles and past either end of the loaded data. Shared by the
 * trade plan and the measure drawings.
 */
import type { IChartApi, Logical } from "lightweight-charts";

/** Index of the last time ≤ `t` in ascending `times` (binary search). */
function floorIndex(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (times[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export class ChartTimeAxis {
  /** Candle open times, chart seconds, ascending. */
  private times: number[] = [];
  private stepSec = 60;

  constructor(private readonly chart: () => IChartApi | null) {}

  setTimes(times: number[]): void {
    this.times = times;
    this.stepSec = this.estimateStep();
  }

  /** Bar spacing, ms — the smallest gap among the newest candles. */
  stepMs(): number {
    return this.stepSec * 1000;
  }

  /** Pane x → chart time, ms; extrapolates past either end of the data. */
  xToTime(x: number): number | null {
    const logical = this.chart()?.timeScale().coordinateToLogical(x);
    const { times, stepSec } = this;
    const n = times.length;
    if (logical == null || !n) return null;
    if (logical <= 0) return (times[0] + logical * stepSec) * 1000;
    if (logical >= n - 1) return (times[n - 1] + (logical - (n - 1)) * stepSec) * 1000;
    const i = Math.floor(logical);
    return (times[i] + (logical - i) * (times[i + 1] - times[i])) * 1000;
  }

  /** Chart time (ms) → pane x; extrapolates past either end of the data. */
  timeToX(ms: number): number | null {
    const { times, stepSec } = this;
    const n = times.length;
    if (!this.chart() || !n) return null;
    const t = ms / 1000;
    let logical: number;
    if (t <= times[0]) logical = (t - times[0]) / stepSec;
    else if (t >= times[n - 1]) logical = n - 1 + (t - times[n - 1]) / stepSec;
    else {
      const i = floorIndex(times, t);
      logical = i + (t - times[i]) / (times[i + 1] - times[i]);
    }
    return this.logicalToX(logical);
  }

  /** Rounds `ms` to the nearest bar open time on the newest bar's grid. */
  snapTime(ms: number): number {
    const last = (this.times.at(-1) ?? 0) * 1000;
    const step = this.stepMs();
    return last + Math.round((ms - last) / step) * step;
  }

  /**
   * Bar position → pane x, also between two bars. The library answers 0 for
   * any position that is not a whole bar, which would throw a drawing's edge
   * to the pane's left side, so the fraction is interpolated here.
   */
  private logicalToX(logical: number): number | null {
    const scale = this.chart()?.timeScale();
    if (!scale) return null;
    const bar = Math.floor(logical);
    const x = scale.logicalToCoordinate(bar as Logical);
    if (x === null || bar === logical) return x;
    const next = scale.logicalToCoordinate((bar + 1) as Logical);
    return next === null ? x : x + (logical - bar) * (next - x);
  }

  private estimateStep(): number {
    const { times } = this;
    let step = Infinity;
    for (let i = Math.max(1, times.length - 20); i < times.length; i += 1) {
      const gap = times[i] - times[i - 1];
      if (gap > 0 && gap < step) step = gap;
    }
    return Number.isFinite(step) ? step : 60;
  }
}
