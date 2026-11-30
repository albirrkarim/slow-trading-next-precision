"use client";

import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { useEffect, useRef } from "react";

import { ChartTimeAxis } from "./ChartTimeAxis";
import type { CandlePoint, ChartContextMenuEvent } from "./types";

/**
 * A right-click on the chart's plot (not the price or time axis) calls
 * `onContextMenu` with the price and bar-snapped time under the pointer,
 * instead of the browser's menu. Off without `onContextMenu`.
 */
export function useChartContextMenu({
  chartRef,
  seriesRef,
  containerRef,
  data,
  onContextMenu,
}: {
  chartRef: { current: IChartApi | null };
  seriesRef: { current: ISeriesApi<any> | null };
  containerRef: { current: HTMLDivElement | null };
  data: CandlePoint[];
  onContextMenu: ((menu: ChartContextMenuEvent) => void) | undefined;
}) {
  const enabled = Boolean(onContextMenu);
  const latest = useRef({ data, onContextMenu });
  useEffect(() => {
    latest.current = { data, onContextMenu };
  }, [data, onContextMenu]);

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;
    const axis = new ChartTimeAxis(() => chartRef.current);

    const open = (event: MouseEvent) => {
      const timeScale = chartRef.current?.timeScale();
      const series = seriesRef.current;
      const show = latest.current.onContextMenu;
      if (!timeScale || !series || !show) return;
      const rect = container.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      // Only the plot: the axes keep the browser's own menu.
      if (x > timeScale.width() || y > container.clientHeight - timeScale.height()) return;
      event.preventDefault();
      // Times are read at the click, so new candles never need a re-render here.
      axis.setTimes(Array.from(new Set(latest.current.data.map((candle) => candle.time))).sort((a, b) => a - b));
      const t = axis.xToTime(x);
      const price = series.coordinateToPrice(y);
      show({
        clientX: event.clientX,
        clientY: event.clientY,
        point: t !== null && price !== null && price > 0 ? { price, t: axis.snapTime(t) } : null,
        stepMs: axis.stepMs(),
      });
    };

    container.addEventListener("contextmenu", open);
    // eslint-disable-next-line consistent-return
    return () => container.removeEventListener("contextmenu", open);
  }, [chartRef, containerRef, enabled, seriesRef]);
}
