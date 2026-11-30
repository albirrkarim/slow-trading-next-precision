"use client";

import { useEffect } from "react";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { LineSeries } from "lightweight-charts";
import { BandSeries, type BandPlotRow } from "./BandSeries";
import { PRICE_SCALE } from "./constants";
import type { OverlayBand, OverlayLine } from "./types";

/**
 * Syncs indicator overlays with the `overlayLines`/`overlayBands` props:
 * translucent band fills first (beneath), then the line series. Rebuilds
 * the set whenever an array identity changes — callers should pass
 * memoized arrays so unrelated renders don't recreate series.
 */
export function useOverlayLines({
    chartRef,
    overlayBands,
    overlayLines,
    bandSeriesRef,
    overlaySeriesRef,
    labels = true,
}: {
    chartRef: { current: IChartApi | null };
    overlayBands: OverlayBand[] | undefined;
    overlayLines: OverlayLine[] | undefined;
    /** Name each line on the price axis; off, the lines are drawn untitled. */
    labels?: boolean;
    bandSeriesRef: { current: ISeriesApi<"Custom">[] };
    overlaySeriesRef: { current: ISeriesApi<"Line">[] };
}) {
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) {
            return;
        }

        overlaySeriesRef.current.forEach((series) => {
            chart.removeSeries(series);
        });
        overlaySeriesRef.current = [];
        bandSeriesRef.current.forEach((series) => {
            chart.removeSeries(series);
        });
        bandSeriesRef.current = [];

        overlayBands?.forEach((band) => {
            const points = (band.data ?? [])
                .filter(
                    (point) =>
                        typeof point?.time === "number" &&
                        Number.isFinite(point.time) &&
                        Number.isFinite(point.upper) &&
                        Number.isFinite(point.lower),
                )
                .sort((a, b) => a.time - b.time);

            if (points.length < 2) {
                return;
            }

            const series = chart.addCustomSeries(new BandSeries(), {
                priceScaleId: PRICE_SCALE,
                fillColor: band.color ?? "rgba(144, 164, 174, 0.18)",
                priceLineVisible: false,
                lastValueVisible: false,
                // Untitled: the rail line series already label each edge —
                // a band title would paint a duplicate axis label at `upper`.
                title: "",
            });

            series.setData(points as BandPlotRow[]);
            bandSeriesRef.current.push(series);
        });

        overlayLines?.forEach((line) => {
            const points = (line.data ?? [])
                .filter(
                    (point) =>
                        typeof point?.time === "number" &&
                        Number.isFinite(point.time) &&
                        Number.isFinite(point.value),
                )
                .sort((a, b) => a.time - b.time);

            if (points.length === 0) {
                return;
            }

            const series = chart.addSeries(LineSeries, {
                priceScaleId: PRICE_SCALE,
                color: line.color ?? "#2962ff",
                lineWidth: (line.lineWidth ?? 2) as any,
                lineStyle: line.lineStyle ?? 0,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
                title: labels ? (line.name ?? "") : "",
            });

            series.setData(points as any);
            overlaySeriesRef.current.push(series);
        });
    }, [chartRef, overlayBands, overlayLines, bandSeriesRef, overlaySeriesRef, labels]);
}
