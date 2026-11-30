"use client";

import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Alert, Box, Chip, CircularProgress, IconButton, Snackbar, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

import CurrencyChart from "@/components/charts/CurrencyChart";
import type { ChartContextMenuEvent } from "@/components/charts/CurrencyChart/types";
import { computePricePrecision } from "@/components/charts/CurrencyChart/precision";
import IndicatorLegend from "@/components/charts/indicators/IndicatorLegend";
import type { ChartIndicatorsApi } from "@/components/charts/indicators/useChartIndicators";
import { useChartOverlays } from "@/components/charts/indicators/useChartOverlays";
import { useElementSize } from "@/components/charts/useElementHeight";
import type { IntervalKlines } from "@/lib/exchange";
import pendingEntry from "@/lib/system/trading/pending-entry";
import planCoinDrafts from "@/lib/system/utils/ui/plan-coin-drafts";
import type { Kline } from "@/lib/system/types/market";
import { CONE_COLORS } from "@/lib/system/utils/ui/chart-indicators";
import manualTrade from "@/lib/system/utils/ui/manual-trade";
import tradePlan, {
  type TradePlanAction,
  type TradePlanSide,
} from "@/lib/system/utils/ui/trade-plan";
import vpointExcursions from "@/lib/system/utils/ui/vpoint-excursions";
import vpoints from "@/lib/system/utils/vpoints";

import type { LiveMarket } from "./binanceLiveSocket";
import ChartContextMenu from "./ChartContextMenu";
import LatestVPoint from "./LatestVPoint";
import LivePulse from "./LivePulse";
import LivePendingEntries from "./manual/LivePendingEntries";
import ManualPositionDialog from "./manual/ManualPositionDialog";
import PositionDetailsDialog from "./manual/PositionDetailsDialog";
import PositionPlanPanel from "./manual/PositionPlanPanel";
import PositionEditDialog from "./manual/PositionEditDialog";
import { usePositionPlans } from "./manual/usePositionPlans";
import type { PendingEntriesApi } from "./manual/usePendingEntries";
import TradePlanPanel from "./TradePlanPanel";
import type { LiveDashboard } from "./useLiveDashboard";
import { useLiveKlines, type LiveStatus } from "./useLiveKlines";
import { useLiveDrawings } from "./useLiveDrawings";

/** Narrower than this (px), a chart starts with its price axis collapsed. */
const COMPACT_AXIS_WIDTH = 600;

const STATUS_CHIP: Record<LiveStatus, { label: string; color: "success" | "warning" | "default" }> = {
  connecting: { color: "default", label: "Connecting…" },
  live: { color: "success", label: "● Live" },
  reconnecting: { color: "warning", label: "Reconnecting…" },
};

/**
 * One coin/interval live chart: streamed candles, scroll-back history, the
 * shared indicator stack (menu + legend + overlays) and stored vPoints.
 * Mount with a `key` per coin/interval/market for fresh state. It fills
 * the height of its container, so several can share a grid.
 */
export default function LiveChart({
  symbol,
  interval,
  market,
  controls,
  actions,
  dashboard,
  indicators,
  pending,
  axisCollapsed,
  onAxisCollapsedChange,
}: {
  symbol: string;
  interval: IntervalKlines;
  market: LiveMarket;
  /** Coin/market/interval pickers rendered at the toolbar's start. */
  controls: ReactNode;
  /** Chart-level buttons rendered at the toolbar's end (e.g. maximize). */
  actions?: ReactNode;
  /** Engine state when signed in: threshold, accounts, open positions. */
  dashboard: LiveDashboard;
  /** The indicator stack, shared by every chart on the page. */
  indicators: ChartIndicatorsApi;
  /** Entries armed on the server, shared by every chart on the page. */
  pending: PendingEntriesApi;
  /** This grid position's price axis: collapsed, shown, or unset (follows the chart's width). */
  axisCollapsed?: boolean;
  onAxisCollapsedChange?: (collapsed: boolean) => void;
}) {
  // Engine's vPoint move threshold — the stored points' entry-guard reference.
  const engineMovePct = dashboard.movePct;
  const live = useLiveKlines({ interval, market, symbol });
  const chartBoxRef = useRef<HTMLDivElement>(null);
  // The chart box takes whatever height the toolbar and position rows leave.
  const box = useElementSize(chartBoxRef, { height: 600, width: 0 });
  const { height } = box;
  // PROD:LAYOUT_STORAGE — the price axis is remembered per grid position; until
  // toggled, it starts collapsed on a narrow chart.
  const axisHidden = axisCollapsed ?? (box.width > 0 && box.width < COMPACT_AXIS_WIDTH);

  // Overlays fold closed candles only, so they rebuild when a candle
  // closes or history loads — not on every live tick.
  const closedKey = `${live.candles.length}:${live.candles.at(-2)?.time}`;
  const closedCandles = useMemo(
    () => live.candles.slice(0, -1),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closedKey],
  );
  // vPoints: the engine's stored points, or detected fresh over every
  // loaded closed candle with the configured thresholds.
  const vPointSource = indicators.config.vPointSource;
  const freshPoints = useMemo(() => {
    if (vPointSource.mode !== "fresh" || closedCandles.length < 2) return [];
    const klines = closedCandles.map(
      (candle) =>
        [candle.time * 1000, String(candle.open), String(candle.high), String(candle.low),
          String(candle.close), String(candle.volume), candle.time * 1000, "0"] as unknown as Kline,
    );
    return vpoints.detectVPoints({
      klines,
      moveThreshold: vPointSource.move,
      retracePercent: vPointSource.retrace,
      symbol,
    });
  }, [closedCandles, symbol, vPointSource]);
  const points = vPointSource.mode === "fresh" ? freshPoints : live.points;
  const vPointTimes = useMemo(() => points.map((point) => point.t), [points]);
  const moveThresholdPct = vPointSource.mode === "fresh" ? vPointSource.move : engineMovePct;
  // Markers carry max excursions. Every point's are worked out from the
  // closed candles, so the loaded history is only walked when a candle closes.
  const settledMarkers = useMemo(
    () => vpointExcursions.markers({ candles: closedCandles, intervalMs: live.intervalMs, moveThresholdPct, points }),
    [closedCandles, live.intervalMs, moveThresholdPct, points],
  );
  // Only the newest point's run to the live mark, so only it follows every
  // tick — over the candles since it formed, not the whole history.
  const vPointMarkers = useMemo(() => {
    if (points.length === 0) return settledMarkers;
    const newest = points.reduce((latest, point) => (point.t > latest.t ? point : latest));
    const startSec = Math.floor(newest.t / live.intervalMs) * (live.intervalMs / 1000);
    let from = live.candles.length;
    while (from > 0 && live.candles[from - 1].time > startSec) from -= 1;
    const [liveMarker] = vpointExcursions.markers({
      candles: live.candles.slice(from),
      intervalMs: live.intervalMs,
      moveThresholdPct,
      points: [newest],
    });
    return [...settledMarkers.slice(0, -1), liveMarker];
  }, [live.candles, live.intervalMs, moveThresholdPct, points, settledMarkers]);
  const overlays = useChartOverlays({
    candles: closedCandles,
    exchange: "binance",
    indicators,
    marketType: market,
    symbol,
    vPointTimes,
  });
  const markers = useMemo(
    () => (indicators.config.vPoints && !indicators.config.hidden ? vPointMarkers : []),
    [indicators.config.hidden, indicators.config.vPoints, vPointMarkers],
  );
  /** The forming candle (the newest one), which moves on every tick. */
  const lastFormingCandle = live.candles.at(-1);
  // The newest volatility point's cone, shown with the Volatility Points layer.
  const newestPoint = useMemo(
    () => (points.length === 0 ? undefined : points.reduce((latest, point) => (point.t > latest.t ? point : latest))),
    [points],
  );
  const coneShown = Boolean(newestPoint) && indicators.config.vPoints && !indicators.config.hidden;
  const coneSteps = useMemo(
    () => (coneShown && newestPoint ? vpointExcursions.cone.steps(newestPoint, closedCandles, live.intervalMs) : []),
    [closedCandles, coneShown, live.intervalMs, newestPoint],
  );
  const vPointCone = useMemo(() => {
    if (!coneShown || !newestPoint || coneSteps.length === 0 || !lastFormingCandle) return undefined;
    const forming = vpointExcursions.cone.next(coneSteps.at(-1), newestPoint, lastFormingCandle.time, lastFormingCandle.close);
    const colors = { down: vPointSource.coneDown ?? CONE_COLORS.down, up: vPointSource.coneUp ?? CONE_COLORS.up };
    return {
      colors,
      key: `${newestPoint.id}:${moveThresholdPct}:${coneSteps.length}:${coneSteps.at(-1)?.time}:${colors.up}:${colors.down}`,
      live: forming,
      price: newestPoint.p,
      startTime: Math.floor(newestPoint.t / live.intervalMs) * (live.intervalMs / 1000),
      steps: coneSteps,
      thresholdPct: moveThresholdPct,
    };
  }, [coneShown, coneSteps, lastFormingCandle, live.intervalMs, moveThresholdPct, newestPoint, vPointSource.coneDown, vPointSource.coneUp]);
  const chip = STATUS_CHIP[live.status];
  // The newest point's marker, shown in the toolbar too (also while the chart's markers are hidden).
  const latestVPoint = vPointMarkers.at(-1);
  // PROD:LIVE_DRAWINGS — plans and measurements, on the server while signed in.
  const plans = useLiveDrawings(symbol);
  const lastCandle = live.candles.at(-1);
  const priceDecimals = useMemo(
    () => computePricePrecision({ data: live.candles }),
    // Decimals only depend on the newest candles' tick size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closedKey],
  );
  const [measuring, setMeasuring] = useState(false);
  /** Where the chart was right-clicked, while its menu is open. */
  const [menu, setMenu] = useState<ChartContextMenuEvent | null>(null);
  // Esc leaves measure mode even before the first point is set.
  useEffect(() => {
    if (!measuring) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMeasuring(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [measuring]);
  // PROD:MANUAL_POSITION_FROM_LIVE — the coin's open positions are drawn
  // beside the operator's drawings. Each drawing carries the position's size
  // and PnL, an edit button (drag its TP, SL and timeout) and a close button.
  const positions = useMemo(
    () => (dashboard.state?.openPositions ?? []).filter((position) => position.symbol.toUpperCase() === symbol),
    [dashboard.state, symbol],
  );
  const chartNow = (lastCandle?.time ?? 0) * 1000;
  const positionPlans = usePositionPlans({
    decimals: priceDecimals,
    mark: lastCandle?.close,
    now: chartNow,
    onChanged: dashboard.refresh,
    onSelect: plans.select,
    positions,
    state: dashboard.state,
  });
  // PROD:PENDING_ENTRY — entries armed on the server draw themselves, locked,
  // with their trigger area; local drawings are marked as drawings only.
  const symbolPending = useMemo(
    () => pending.entries.filter((entry) => entry.symbol === symbol),
    [pending.entries, symbol],
  );
  const pendingPlans = useMemo(
    () =>
      symbolPending
        .filter((entry) => entry.status === "waiting")
        // The close button on an armed drawing disarms it.
        .map((entry) => {
          // Sized as if it fills at the entry line, so TP and SL show their USDT result.
          const notional = entry.marginUsdt * entry.leverage;
          return {
            ...tradePlan.fromPending({ ...entry, band: pendingEntry.band(entry) }),
            actions: ["close"] as TradePlanAction[],
            size: {
              entry: entry.entry,
              entryFeeUsdt: notional * manualTrade.defaultFeeRate,
              feeRate: manualTrade.defaultFeeRate,
              quantity: notional / entry.entry,
            },
          };
        }),
    [symbolPending],
  );
  const drawnPlans = useMemo(
    () => [
      ...plans.plans.map((plan) => (dashboard.state ? { ...plan, tag: "DRAWING" } : plan)),
      ...positionPlans.plans,
      ...pendingPlans,
    ],
    [dashboard.state, pendingPlans, plans.plans, positionPlans.plans],
  );
  const [entryPlanId, setEntryPlanId] = useState<string | null>(null);
  const entryPlan = plans.plans.find((plan) => plan.id === entryPlanId);
  const [notice, setNotice] = useState<string | null>(null);
  /** Account of the position whose drawing is being acted on. */
  const activeAccount = dashboard.state?.accounts.find(
    (account) => account.slug === positionPlans.active?.position.account,
  );
  /** Cancels an armed entry and gives its drawing back, ready to edit and re-arm. */
  const disarm = async (id: string) => {
    const entry = symbolPending.find((item) => item.id === id);
    if (!entry) return;
    const error = await pending.cancel(id);
    if (error) {
      setNotice(error);
      return;
    }
    const { band: _band, locked: _locked, retrace: _retrace, tag: _tag, ...drawing } = tradePlan.fromPending({
      ...entry,
      band: pendingEntry.band(entry),
    });
    plans.add({ ...drawing, id: `d${entry.id}` });
    setNotice(`${symbol} entry disarmed. Its drawing is back for you to edit or arm again.`);
  };
  /** Draws a long or short plan at the right-clicked price and bar. */
  const drawAt = (side: TradePlanSide, at: ChartContextMenuEvent) => {
    if (!at.point) return;
    // A new drawing is always shown, even while plans are hidden.
    indicators.setPlan(true);
    plans.add(tradePlan.create({ price: at.point.price, side, stepMs: at.stepMs, t: at.point.t }));
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1, height: "100%", minHeight: 0 }}>
      {/* Drawing, measuring and indicators live in the chart's right-click menu. */}
      <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
        {controls}
        {live.status === "live" ? (
          <LivePulse />
        ) : (
          <Chip color={chip.color} label={chip.label} size="small" variant="outlined" />
        )}
        {latestVPoint && <LatestVPoint marker={latestVPoint} />}
        {measuring && (
          <Chip
            color="primary"
            label="Measuring: click two points · Esc cancels"
            onDelete={() => setMeasuring(false)}
            size="small"
          />
        )}
        {live.loadingOlder && (
          <Typography color="text.secondary" variant="caption">
            Loading older candles…
          </Typography>
        )}
        {live.reachedStart && (
          <Typography color="text.secondary" variant="caption">
            Start of history
          </Typography>
        )}
        {actions && <Box sx={{ ml: "auto" }}>{actions}</Box>}
      </Box>
      {live.error && <Alert severity="error">{live.error}</Alert>}
      {dashboard.state && (
        <LivePendingEntries
          decimals={priceDecimals}
          entries={symbolPending}
          nameOf={(slug) => dashboard.state?.accounts.find((account) => account.slug === slug)?.name ?? slug}
          now={chartNow}
        />
      )}
      <Box ref={chartBoxRef} sx={{ flex: 1, minHeight: 120, overflow: "hidden", position: "relative" }}>
        {onAxisCollapsedChange && (
          <IconButton
            aria-label={axisHidden ? "Show the price axis" : "Collapse the price axis"}
            onClick={() => onAxisCollapsedChange(!axisHidden)}
            size="small"
            sx={{
              bgcolor: "background.paper",
              border: 1,
              borderColor: "divider",
              p: 0.125,
              position: "absolute",
              right: 4,
              top: 4,
              zIndex: 3,
              "&:hover": { bgcolor: "background.paper" },
            }}
            title={axisHidden ? "Show the price axis" : "Collapse the price axis"}
          >
            {axisHidden ? <ChevronLeftIcon sx={{ fontSize: 16 }} /> : <ChevronRightIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        )}
        {live.loading && (
          <Box sx={{ display: "flex", justifyContent: "center", left: 0, position: "absolute", right: 0, top: 80, zIndex: 4 }}>
            <CircularProgress />
          </Box>
        )}
        <IndicatorLegend
          hasEntryAnchor={false}
          hasPlan={drawnPlans.length > 0}
          hasVPoints
          indicators={indicators}
          sourceCandles={overlays.sourceCandles}
          vPointSource
        />
        <PositionPlanPanel api={positionPlans} decimals={priceDecimals} isLive={dashboard.state?.activeMode === "live"} />
        {indicators.config.plan && plans.selected && !positionPlans.active && (
          <TradePlanPanel
            decimals={priceDecimals}
            onChange={plans.replace}
            onClose={() => plans.select(null)}
            onOpenPosition={dashboard.state && lastCandle ? () => setEntryPlanId(plans.selected!.id) : undefined}
            onRemove={() => plans.remove(plans.selected!.id)}
            plan={plans.selected}
            symbol={symbol}
          />
        )}
        <CurrencyChart
          data={live.candles}
          entryOrders={[]}
          followLatest
          height={height}
          markers={markers}
          onChartContextMenu={setMenu}
          onNearLeftEdge={live.loadOlder}
          onVisibleRangeChange={(range) => live.noteVisibleFrom(range.from)}
          onSelectTradePlan={plans.select}
          onTradePlanAction={(plan, action) => {
            if (positionPlans.act(plan, action)) return;
            if (action === "close" && plan.id.startsWith("pending:")) void disarm(plan.id.slice("pending:".length));
          }}
          onTradePlansChange={(next) => {
            positionPlans.drag(next);
            // Only the operator's own drawings are stored; positions and armed entries are the server's.
            plans.setAll(next.filter((plan) => !plan.locked && !plan.anchored).map(({ tag: _tag, ...plan }) => plan));
          }}
          overlayBands={overlays.overlayBands}
          overlayLabels={indicators.config.labels}
          priceAxis={!axisHidden}
          vPointCone={vPointCone}
          overlayLines={overlays.overlayLines}
          measures={plans.measures}
          measuring={measuring}
          onMeasuresChange={plans.setMeasures}
          onMeasuringChange={setMeasuring}
          selectedTradePlanId={plans.selectedId}
          tradePlans={indicators.config.plan ? drawnPlans : undefined}
        />
        <ChartContextMenu
          decimals={priceDecimals}
          indicators={indicators}
          menu={menu}
          onClose={() => setMenu(null)}
          onDraw={drawAt}
          onMeasure={() => setMeasuring(true)}
        />
      </Box>
      {entryPlan && dashboard.state && lastCandle && (
        <ManualPositionDialog
          decimals={priceDecimals}
          key={entryPlan.id}
          mark={lastCandle.close}
          movePct={engineMovePct}
          onArm={pending.arm}
          onArmed={() => {
            setNotice(`${symbol} entry armed. It is saved on the server and checked every minute.`);
            // The armed entry now draws itself; the drawing is done.
            plans.remove(entryPlan.id);
            setEntryPlanId(null);
          }}
          onClose={() => setEntryPlanId(null)}
          onOpened={(outcome) => {
            const fill = outcome.position?.opened.price;
            const preview = outcome.estimate?.markPrice;
            setNotice(
              `${symbol} position opened` +
                (fill ? ` at ${fill.toFixed(priceDecimals)}` : "") +
                (fill && preview ? ` (preview ${preview.toFixed(priceDecimals)}, ${(((fill - preview) / preview) * 100).toFixed(3)}% apart)` : "") +
                ".",
            );
            // The position's own plan now draws itself; the drawing is done.
            plans.remove(entryPlan.id);
            setEntryPlanId(null);
            void dashboard.refresh();
          }}
          plan={entryPlan}
          state={dashboard.state}
          symbol={symbol}
        />
      )}
      {positionPlans.active?.mode.kind === "info" && (
        <PositionDetailsDialog
          accountName={positionPlans.active.accountName}
          accountTrading={activeAccount?.trading}
          decimals={priceDecimals}
          now={chartNow}
          onClose={positionPlans.cancel}
          position={positionPlans.active.position}
        />
      )}
      {positionPlans.active?.mode.kind === "rules" && activeAccount && (
        <PositionEditDialog
          accountName={positionPlans.active.accountName}
          accountTrading={activeAccount.trading}
          busy={positionPlans.busy}
          decimals={priceDecimals}
          error={positionPlans.error}
          isLive={dashboard.state?.activeMode === "live"}
          key={positionPlans.active.mode.id}
          mark={lastCandle?.close}
          movePct={engineMovePct}
          onClose={positionPlans.cancel}
          onSave={(edit) => void positionPlans.saveEdit(edit)}
          position={positionPlans.active.position}
          trackedCoins={dashboard.state ? planCoinDrafts.tracked(dashboard.state) : []}
          spendableUsdt={
            dashboard.state?.accountSummaries.find((summary) => summary.slug === activeAccount.slug)?.balances
              .spendableQuoteAsset ?? 0
          }
        />
      )}
      <Snackbar autoHideDuration={8000} onClose={() => setNotice(null)} open={Boolean(notice)}>
        <Alert onClose={() => setNotice(null)} severity="success" variant="filled">
          {notice}
        </Alert>
      </Snackbar>
    </Box>
  );
}
