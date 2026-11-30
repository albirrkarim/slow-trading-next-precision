"use client";

import type { IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import { LineSeries, LineStyle } from "lightweight-charts";
import { useEffect, useRef } from "react";

import type { ConeStep } from "@/lib/system/utils/ui/vpoint-excursions";

import { BandSeries } from "./BandSeries";
import { PRICE_SCALE } from "./constants";

/** The newest volatility point's cone, as the chart draws it. */
export interface VPointCone {
  /** Changes when the point or the closed candles change: the cone is redrawn in full. */
  key: string;
  price: number;
  /** The point's candle, chart seconds: where the cone starts, at the point's price. */
  startTime: number;
  /** Move threshold, percent: the outer bounds reach the price ± this at the newest candle. */
  thresholdPct: number;
  /** Hex colours of the rise side and the drop side. */
  colors: { up: string; down: string };
  /** Steps over the closed candles, from the point's own candle on. */
  steps: ConeStep[];
  /** The forming candle's step, moved on every tick. */
  live?: ConeStep;
}

/** "#26a69a" → "38, 166, 154", for an rgba() colour. */
function rgb(hex: string): string {
  const part = (from: number) => Number.parseInt(hex.slice(from, from + 2), 16);
  return `${part(1)}, ${part(3)}, ${part(5)}`;
}

/** Hidden from the price scale's autoscale, so the cone never squeezes the candles. */
const NO_AUTOSCALE = () => null;
const QUIET = {
  crosshairMarkerVisible: false,
  lastValueVisible: false,
  priceLineVisible: false,
  priceScaleId: PRICE_SCALE,
  title: "",
} as const;

type Line = ISeriesApi<"Line">;
type Band = ISeriesApi<"Custom">;

interface ConeSeries {
  top: Line;
  maxUp: Line;
  equal: Line;
  maxDown: Line;
  bottom: Line;
  /** Between the largest rise and the upper bound: room left before the threshold. */
  upper: Band;
  /** Between the price and the largest rise: the rise so far. */
  midUpper: Band;
  midLower: Band;
  lower: Band;
}

/**
 * Every series' point for one step. The outer bounds are diagonals: they
 * start at the point's price on its own candle and widen in a straight line
 * to the price ± the threshold at `endTime` (the newest candle) — and wrap
 * the moves: where a largest move is already past its diagonal, the bound
 * follows that move.
 */
function rows(cone: VPointCone, step: ConeStep, endTime: number) {
  const time = step.time as UTCTimestamp;
  const { price, startTime, thresholdPct } = cone;
  const along = endTime > startTime ? Math.min(1, Math.max(0, (step.time - startTime) / (endTime - startTime))) : 1;
  const maxUp = price * (1 + step.up / 100);
  const maxDown = price * (1 - step.down / 100);
  // The bounds wrap the moves: where the price already went past a diagonal,
  // the bound follows the largest move there, so the inner area never sticks out.
  const top = Math.max(price * (1 + (thresholdPct / 100) * along), maxUp);
  const bottom = Math.min(price * (1 - (thresholdPct / 100) * along), maxDown);
  return {
    bottom: { time, value: bottom },
    equal: { time, value: price },
    lower: { lower: bottom, time, upper: maxDown },
    maxDown: { time, value: maxDown },
    maxUp: { time, value: maxUp },
    midLower: { lower: maxDown, time, upper: price },
    midUpper: { lower: price, time, upper: maxUp },
    top: { time, value: top },
    upper: { lower: maxUp, time, upper: top },
  };
}

/**
 * Draws the newest volatility point's cone from the point to the newest
 * candle: two diagonals widening from the point's price to the price ± the
 * move threshold at the newest candle (outer bounds), the price ± its
 * largest rise and drop so far, and the price itself, with fills between
 * them. The closed candles set the whole cone once per candle; a tick only
 * moves its newest step.
 */
export function useVPointCone({ chartRef, cone }: { chartRef: { current: IChartApi | null }; cone: VPointCone | undefined }) {
  const seriesRef = useRef<ConeSeries | null>(null);
  const enabled = Boolean(cone);
  const up = cone?.colors.up;
  const down = cone?.colors.down;

  useEffect(() => {
    const chart = chartRef.current;
    if (!enabled || !chart || !up || !down) return undefined;
    const UP = rgb(up);
    const DOWN = rgb(down);
    const band = (color: string, alpha: number) =>
      chart.addCustomSeries(new BandSeries(), { ...QUIET, autoscaleInfoProvider: NO_AUTOSCALE, fillColor: `rgba(${color}, ${alpha})` });
    const line = (color: string, lineStyle: LineStyle, lineWidth: 1 | 2 = 1) =>
      chart.addSeries(LineSeries, { ...QUIET, autoscaleInfoProvider: NO_AUTOSCALE, color, lineStyle, lineWidth });
    const series: ConeSeries = {
      lower: band(DOWN, 0.05),
      midLower: band(DOWN, 0.14),
      midUpper: band(UP, 0.14),
      upper: band(UP, 0.05),
      bottom: line(`rgba(${DOWN}, 0.7)`, LineStyle.Dashed),
      equal: line("rgba(120, 144, 156, 0.9)", LineStyle.Dotted),
      maxDown: line(`rgba(${DOWN}, 0.9)`, LineStyle.Solid),
      maxUp: line(`rgba(${UP}, 0.9)`, LineStyle.Solid),
      top: line(`rgba(${UP}, 0.7)`, LineStyle.Dashed),
    };
    seriesRef.current = series;
    return () => {
      seriesRef.current = null;
      // The chart may already be gone on unmount: reading the ref now is the point.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (chartRef.current !== chart) return;
      try {
        for (const item of Object.values(series)) chart.removeSeries(item);
      } catch {
        // The chart was destroyed first: its series went with it.
      }
    };
    // New colours rebuild the series; the cone's key carries them, so the data follows.
  }, [chartRef, down, enabled, up]);

  // The whole cone, once per closed candle (or a new point).
  const key = cone?.key;
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !cone) return;
    const all = cone.live && cone.live.time > (cone.steps.at(-1)?.time ?? -1) ? [...cone.steps, cone.live] : cone.steps;
    const endTime = all.at(-1)?.time ?? cone.startTime;
    const data = all.map((step) => rows(cone, step, endTime));
    for (const name of Object.keys(series) as (keyof ConeSeries)[]) {
      (series[name] as ISeriesApi<any>).setData(data.map((row) => row[name]));
    }
    // Only the key decides a full redraw; ticks go through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);

  // A tick: only the newest step moves.
  const live = cone?.live;
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !cone || !live) return;
    const row = rows(cone, live, live.time);
    try {
      for (const name of Object.keys(series) as (keyof ConeSeries)[]) {
        (series[name] as ISeriesApi<any>).update(row[name]);
      }
    } catch {
      // Older than the newest drawn step (a refresh in between): the next full redraw covers it.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);
}
