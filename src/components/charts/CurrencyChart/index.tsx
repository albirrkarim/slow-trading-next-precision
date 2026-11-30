"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "@mui/material/styles";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { createChart, ColorType, CandlestickSeries, createSeriesMarkers, HistogramSeries } from "lightweight-charts";
import type { Marker } from "@/lib/system/utils/ui/chart-markers";
import type {
    ChartProps,
    MarkerHoverState,
    TrajectoryDirection,
    TrajectoryHoverState,
    TrajectoryMetaPoint,
} from "./types";
import { activePositionToMarkers, aimPositionToMarkers } from "./markers";
import {
    BetterCloseOverlay,
    MarkerHoverTooltip,
    TrajectoryHoverTooltip,
} from "./overlays";
import { PRICE_SCALE } from "./constants";
import { computePricePrecision } from "./precision";
import { createCrosshairHandler } from "./crosshair";
import {
    getMaxProjectedTime,
    padDataWithFutureWhitespace,
} from "./trajectory";
import { useBetterCloseLine } from "./useBetterCloseLine";
import { useEntryOrderLines, usePriceLines } from "./usePriceLines";
import { useTrajectorySeries } from "./useTrajectorySeries";
import { useChartContextMenu } from "./useChartContextMenu";
import { useVPointCone } from "./useVPointCone";
import { useOverlayLines } from "./useOverlayLines";
import { useMeasure } from "./useMeasure";
import { useTradePlans } from "./useTradePlans";

/** Right margin in live mode — wide enough for an indicator name badge. */
const LIVE_RIGHT_MARGIN_PX = 120;

export default function CurrencyChart({ data, markers, activePosition, aimPosition, dashedEntryPriceLine = false, tpPrice, slPrice, betterToCloseAt, entryOrders, height = 400, trajectory, trajectoryAnchor, trajectoryDirection, initialVisibleRange, overlayLines, overlayLabels = true, overlayBands, onNearLeftEdge, followLatest = false, tradePlans, selectedTradePlanId, onTradePlansChange, onSelectTradePlan, placingTradePlan = false, onPlaceTradePlan, onTradePlanAction, onChartContextMenu, onVisibleRangeChange, vPointCone, priceAxis = true, measuring = false, onMeasuringChange, measures, onMeasuresChange }: ChartProps) {
    const theme = useTheme();
    const chartTextColor = theme.palette.text.secondary;
    const chartGridColor = theme.palette.divider;
    const chartEntryLineColor = theme.palette.text.primary;
    const chartContainerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<any> | null>(null);
    const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
    const trajectorySeriesRef = useRef<ISeriesApi<"Line">[]>([]);
    const overlaySeriesRef = useRef<ISeriesApi<"Line">[]>([]);
    const bandSeriesRef = useRef<ISeriesApi<"Custom">[]>([]);
    const trajectoryMetaRef = useRef<Map<ISeriesApi<"Line">, TrajectoryMetaPoint[]>>(new Map());
    const trajectoryAnchorPriceRef = useRef<number | undefined>(trajectoryAnchor?.price);
    const trajectoryDirectionRef = useRef<TrajectoryDirection>(trajectoryDirection);
    const markersPrimitiveRef = useRef<any>(null);
    const resolvedAimPosition =
        aimPosition ?? activePosition?.strategy.entry.feature?.aimPosition;
    const [trajectoryHover, setTrajectoryHover] = useState<TrajectoryHoverState | null>(null);
    const [markerHover, setMarkerHover] = useState<MarkerHoverState | null>(null);
    const markerMetaRef = useRef<Marker[]>([]);
    const previousDataWindowRef = useRef<{ firstTime: number; lastTime: number } | null>(null);
    const onNearLeftEdgeRef = useRef(onNearLeftEdge);
    useEffect(() => {
        onNearLeftEdgeRef.current = onNearLeftEdge;
    }, [onNearLeftEdge]);
    const previousProjectedTimeRef = useRef<number | null>(null);
    /**
     * The candle list last given to the chart in full, and whether a live
     * tick may update its newest candle in place (it was already in order,
     * without duplicates or future padding).
     */
    const appliedDataRef = useRef<{ data: ChartProps["data"]; inPlace: boolean } | null>(null);
    const onVisibleRangeChangeRef = useRef(onVisibleRangeChange);
    useEffect(() => {
        onVisibleRangeChangeRef.current = onVisibleRangeChange;
    }, [onVisibleRangeChange]);

    useEffect(() => {
        trajectoryAnchorPriceRef.current = trajectoryAnchor?.price;
        trajectoryDirectionRef.current = trajectoryDirection;
    }, [trajectoryAnchor?.price, trajectoryDirection]);

    useEffect(() => {
        if (!chartContainerRef.current) return;

        const chart = createChart(chartContainerRef.current, {
            layout: {
                // No TradingView logo over the candles (as in BlackSwanKlineChart).
                attributionLogo: false,
                background: { type: ColorType.Solid, color: "transparent" },
                textColor: chartTextColor,
            },
            width: chartContainerRef.current.clientWidth,
            height,
            grid: {
                vertLines: { color: chartGridColor },
                horzLines: { color: chartGridColor },
            },
            timeScale: {
                timeVisible: true,
                secondsVisible: true,
                // Default 0.5px caps zoom-out at ~2 days of 1m candles; allow
                // TradingView-style zoom across the whole loaded window and
                // let the library merge sub-pixel bars so it stays fast.
                minBarSpacing: 0.01,
                enableConflation: true,
            },
        });

        const candlestickSeries = chart.addSeries(CandlestickSeries, {
            priceScaleId: PRICE_SCALE,
            upColor: "#26a69a",
            downColor: "#ef5350",
            borderVisible: false,
            wickUpColor: "#26a69a",
            wickDownColor: "#ef5350"
        });

        markersPrimitiveRef.current = createSeriesMarkers(candlestickSeries, []);

        const volumeSeries = chart.addSeries(HistogramSeries, {
            color: "#26a69a",
            priceFormat: {
                type: "volume",
            },
            priceScaleId: "", // Set as an overlay
        });

        volumeSeries.priceScale().applyOptions({
            scaleMargins: {
                top: 0.8, // Highest volume bar will be 80% down the chart
                bottom: 0,
            },
        });

        chartRef.current = chart;
        seriesRef.current = candlestickSeries;
        volumeSeriesRef.current = volumeSeries;

        const handleCrosshairMove = createCrosshairHandler({
            chartContainerRef,
            seriesRef,
            trajectoryMetaRef,
            markerMetaRef,
            trajectoryAnchorPriceRef,
            trajectoryDirectionRef,
            setTrajectoryHover,
            setMarkerHover,
        });

        chart.subscribeCrosshairMove(handleCrosshairMove);

        // Scroll-back: ask the owner for older history once the left edge of
        // the loaded data comes within a few bars of the viewport.
        const handleRangeChange = (range: { from: number; to: number } | null) => {
            // How many bars of empty space show left of the data, so the owner can load that much at once.
            if (range && range.from < 30) onNearLeftEdgeRef.current?.(Math.max(0, Math.ceil(-range.from)));
            if (range) onVisibleRangeChangeRef.current?.(range);
        };
        chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);

        // Track the container, not the window — a dialog toggling fullscreen
        // resizes the chart without any window resize event.
        const container = chartContainerRef.current;
        const resizeObserver = new ResizeObserver(() => {
            chart.applyOptions({ width: container.clientWidth || 0 });
        });
        resizeObserver.observe(container);

        // eslint-disable-next-line consistent-return
        return () => {
            resizeObserver.disconnect();
            chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
            chart.unsubscribeCrosshairMove(handleCrosshairMove);
            chart.remove();
            // Later cleanups (overlay hooks) see the chart is gone and leave it alone.
            if (chartRef.current === chart) chartRef.current = null;
            seriesRef.current = null;
            volumeSeriesRef.current = null;
            markersPrimitiveRef.current = null;
        };
        // Height is applied in place below — recreating the chart would drop
        // the series data set by the other effects.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        chartRef.current?.applyOptions({ height });
    }, [height]);

    // A hidden price axis gives the candles the full width; the axis labels go with it.
    useEffect(() => {
        chartRef.current?.applyOptions({ rightPriceScale: { visible: priceAxis } });
    }, [priceAxis]);

    // Live mode (TradingView-like): a fixed pixel margin right of the newest
    // candle keeps the indicator name badges off the price action, and the
    // wheel zoom keeps the right bar in place instead of zooming around the
    // cursor, so zooming out grows history leftward.
    useEffect(() => {
        chartRef.current?.applyOptions({
            timeScale: {
                rightBarStaysOnScroll: followLatest,
                rightOffsetPixels: followLatest ? LIVE_RIGHT_MARGIN_PX : undefined,
            },
        });
    }, [followLatest]);

    // Keep chart colors in sync with the MUI theme without recreating it.
    useEffect(() => {
        chartRef.current?.applyOptions({
            layout: {
                background: { type: ColorType.Solid, color: "transparent" },
                textColor: chartTextColor,
            },
            grid: {
                vertLines: { color: chartGridColor },
                horzLines: { color: chartGridColor },
            },
        });
    }, [chartGridColor, chartTextColor]);

    // Update data
    useEffect(() => {
        if (seriesRef.current && volumeSeriesRef.current && data.length > 0) {
            // A live tick only changes the newest candle, or adds one: those are
            // updated in place, so the work per tick does not grow with how much
            // history is loaded. Everything else reloads the series in full.
            const applied = appliedDataRef.current;
            const known = applied?.data.length ?? 0;
            let tickApplied = false;
            if (
                applied?.inPlace &&
                known >= 2 &&
                (data.length === known || data.length === known + 1) &&
                data[0] === applied.data[0] &&
                data[known - 2] === applied.data[known - 2]
            ) {
                const projected = getMaxProjectedTime({ markers, trajectory, trajectoryAnchor, betterToCloseAt });
                const last = data[data.length - 1];
                if (projected === null || projected <= last.time) {
                    try {
                        for (let index = known - 1; index < data.length; index += 1) {
                            const candle = data[index] as any;
                            seriesRef.current.update(candle);
                            volumeSeriesRef.current.update(
                                typeof candle.volume === "number" && Number.isFinite(candle.volume)
                                    ? { time: candle.time, value: candle.volume, color: candle.close >= candle.open ? "#26a69a" : "#ef5350" }
                                    : { time: candle.time },
                            );
                        }
                        appliedDataRef.current = { data, inPlace: true };
                        previousDataWindowRef.current = { firstTime: data[0].time, lastTime: last.time };
                        tickApplied = true;
                    } catch {
                        // The series refused the update (out of order): reload it in full below.
                    }
                }
            }
            if (!tickApplied) {
            // Sort and deduplicate data by time
            const uniqueDataMap = new Map();
            data.forEach((item) => uniqueDataMap.set(item.time, item));
            const sortedData = Array.from(uniqueDataMap.values()).sort(
                (a, b) => a.time - b.time
            );
            const firstTime = sortedData[0]?.time;
            const lastTime = sortedData[sortedData.length - 1]?.time;
            const previousDataWindow = previousDataWindowRef.current;
            const chart = chartRef.current;
            const shouldPreserveVisibleRange =
                Boolean(previousDataWindow) &&
                typeof firstTime === "number" &&
                typeof lastTime === "number" &&
                previousDataWindow?.firstTime === firstTime &&
                lastTime >= previousDataWindow.lastTime;
            const visibleLogicalRange = shouldPreserveVisibleRange
                ? chart?.timeScale().getVisibleLogicalRange() ?? null
                : null;
            const dataWindowChanged =
                !previousDataWindow ||
                previousDataWindow.firstTime !== firstTime ||
                previousDataWindow.lastTime !== lastTime;
            const maxProjectedTime = getMaxProjectedTime({
                markers,
                trajectory,
                trajectoryAnchor,
                betterToCloseAt,
            });
            const projectedTimeChanged = previousProjectedTimeRef.current !== maxProjectedTime;
            const paddedData = padDataWithFutureWhitespace({
                data: sortedData as any,
                targetTime: maxProjectedTime,
            });

            const precision = computePricePrecision({
                data: sortedData as any,
                activePosition,
                aimPosition: resolvedAimPosition,
                trajectory,
            });
            const minMove = 1 / Math.pow(10, precision);
            seriesRef.current.applyOptions({
                priceFormat: {
                    type: "price",
                    precision,
                    minMove,
                },
            });

            seriesRef.current.setData(paddedData as any);

            const volumeData = paddedData.map((d: any) =>
                typeof d.volume === "number" && Number.isFinite(d.volume)
                    ? {
                        time: d.time,
                        value: d.volume,
                        color: d.close >= d.open ? "#26a69a" : "#ef5350",
                    }
                    : { time: d.time },
            );
            volumeSeriesRef.current.setData(volumeData as any);

            if (followLatest) {
                // Live mode: the right-anchored time scale already keeps the
                // scroll position and right margin across updates, follows
                // new bars, and holds the viewport when history is prepended
                // (scroll-back) — re-applying a saved range would undo that.
            } else if (visibleLogicalRange && chart) {
                chart.timeScale().setVisibleLogicalRange(visibleLogicalRange);
            } else if (chart && initialVisibleRange && dataWindowChanged) {
                chart.timeScale().setVisibleRange({
                    from: initialVisibleRange.from as any,
                    to: initialVisibleRange.to as any,
                });
            } else if (chart && projectedTimeChanged) {
                chart.timeScale().fitContent();
            }

            if (typeof firstTime === "number" && typeof lastTime === "number") {
                previousDataWindowRef.current = { firstTime, lastTime };
            }
            previousProjectedTimeRef.current = maxProjectedTime;
            appliedDataRef.current = {
                data,
                inPlace:
                    paddedData.length === sortedData.length &&
                    sortedData.length === data.length &&
                    sortedData.every((item, index) => item === data[index]),
            };
            }

            // Update markers (lightweight-charts v5 uses a markers primitive)
            if (markersPrimitiveRef.current?.setMarkers) {
                const m = Array.isArray(markers) ? [...markers] : [];

                if (activePosition) {
                    // Add active position marker (entry)
                    m.push(...activePositionToMarkers(activePosition));
                }

                if (resolvedAimPosition) {
                    m.push(...aimPositionToMarkers(resolvedAimPosition));
                }

                m.sort((a, b) => a.time - b.time);
                markerMetaRef.current = m;
                markersPrimitiveRef.current.setMarkers(m);
            }

            // Remove existing pricelines if any (not directly supported by API to "clear", so we rely on finding unique ones or recreation)
            // A better way is to store references to pricelines, but lightweight-charts React wrappers are complex.
            // For raw usage, we might need to remove them manually if the method exists, or just keep it simple.
            // Actually, `createPriceLine` returns an object with `applyOptions` and `remove`.

            // NOTE: Since we are re-using the chart series, we should probably clear pricelines.
            // However, lightweight-charts doesn't have a clearPriceLines method on the series.
            // We would need to track them. Ideally we would rebuild chart on position change or track strictly.
            // For now, let's proceed with adding it. If multiple lines heap up, we might need a ref to existingLine.
        }
    }, [activePosition, betterToCloseAt, data, followLatest, initialVisibleRange, markers, resolvedAimPosition, trajectory, trajectoryAnchor]);

    const betterCloseLineX = useBetterCloseLine({
        chartRef,
        chartContainerRef,
        betterToCloseAt,
        data,
        height,
        markers,
        trajectory,
        trajectoryAnchor,
    });

    useTrajectorySeries({
        chartRef,
        trajectory,
        trajectoryAnchor,
        trajectorySeriesRef,
        trajectoryMetaRef,
        setTrajectoryHover,
    });

    usePriceLines({
        seriesRef,
        activePosition,
        chartEntryLineColor,
        dashedEntryPriceLine,
        resolvedAimPosition,
        tpPrice,
        slPrice,
    });

    useEntryOrderLines({
        seriesRef,
        entryOrders,
    });

    useOverlayLines({
        labels: overlayLabels,
        chartRef,
        overlayBands,
        overlayLines,
        bandSeriesRef,
        overlaySeriesRef,
    });

    // Before useTradePlans: a measuring click must reach the measure tool first.
    useMeasure({
        chartRef,
        seriesRef,
        containerRef: chartContainerRef,
        data,
        measuring,
        onMeasuringChange,
        measures,
        onMeasuresChange,
        // One selection at a time: picking a measurement drops the selected plan.
        onSelect: (id) => {
            if (id) onSelectTradePlan?.(null);
        },
    });

    useTradePlans({
        chartRef,
        seriesRef,
        containerRef: chartContainerRef,
        data,
        plans: tradePlans,
        selectedId: selectedTradePlanId,
        onChange: onTradePlansChange,
        onSelect: onSelectTradePlan,
        placing: placingTradePlan,
        onPlace: onPlaceTradePlan,
        onAction: onTradePlanAction,
    });

    useVPointCone({ chartRef, cone: vPointCone });

    useChartContextMenu({
        chartRef,
        seriesRef,
        containerRef: chartContainerRef,
        data,
        onContextMenu: onChartContextMenu,
    });

    const betterCloseLabel =
        typeof betterToCloseAt === "number" && Number.isFinite(betterToCloseAt) && betterToCloseAt > 0
            ? new Date(betterToCloseAt).toLocaleString()
            : null;

    return (
        <div ref={chartContainerRef} style={{ position: "relative" }}>
            <BetterCloseOverlay label={betterCloseLabel} lineX={betterCloseLineX} />
            {trajectoryHover ? (
                <TrajectoryHoverTooltip hover={trajectoryHover} />
            ) : null}
            {!trajectoryHover && markerHover ? (
                <MarkerHoverTooltip hover={markerHover} />
            ) : null}
        </div>
    );
}
