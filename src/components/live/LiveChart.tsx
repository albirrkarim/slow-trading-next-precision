"use client";

import NotificationsNoneIcon from "@mui/icons-material/NotificationsNone";
import StraightenIcon from "@mui/icons-material/Straighten";
import { Alert, Badge, Box, Button, Chip, CircularProgress, Snackbar, Tooltip, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { useMemo, useRef, useState } from "react";

import CurrencyChart from "@/components/charts/CurrencyChart";
import { computePricePrecision } from "@/components/charts/CurrencyChart/precision";
import IndicatorLegend from "@/components/charts/indicators/IndicatorLegend";
import IndicatorsMenu from "@/components/charts/indicators/IndicatorsMenu";
import type { ChartIndicatorsApi } from "@/components/charts/indicators/useChartIndicators";
import { useChartOverlays } from "@/components/charts/indicators/useChartOverlays";
import { useElementHeight } from "@/components/charts/useElementHeight";
import type { IntervalKlines } from "@/lib/exchange";
import pendingEntry from "@/lib/system/trading/pending-entry";
import type { Kline } from "@/lib/system/types/market";
import manualTrade from "@/lib/system/utils/ui/manual-trade";
import tradePlan, {
  type TradePlanAction,
  type TradePlanPoint,
  type TradePlanSide,
} from "@/lib/system/utils/ui/trade-plan";
import vpointExcursions from "@/lib/system/utils/ui/vpoint-excursions";
import vpoints from "@/lib/system/utils/vpoints";

import AlertsDialog from "./alerts/AlertsDialog";
import type { AlertsApi } from "./alerts/useAlerts";
import type { LiveMarket } from "./binanceLiveSocket";
import LivePendingEntries from "./manual/LivePendingEntries";
import ManualPositionDialog from "./manual/ManualPositionDialog";
import PositionDetailsDialog from "./manual/PositionDetailsDialog";
import PositionPlanPanel from "./manual/PositionPlanPanel";
import PositionRulesDialog from "./manual/PositionRulesDialog";
import { usePositionPlans } from "./manual/usePositionPlans";
import type { PendingEntriesApi } from "./manual/usePendingEntries";
import TradePlanButtons from "./TradePlanButtons";
import TradePlanPanel from "./TradePlanPanel";
import type { LiveDashboard } from "./useLiveDashboard";
import { useLiveKlines, type LiveStatus } from "./useLiveKlines";
import { useLiveDrawings } from "./useLiveDrawings";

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
  alerts,
  pending,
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
  /** The operator's alert rules, shared by every chart on the page. */
  alerts: AlertsApi;
  /** Entries armed on the server, shared by every chart on the page. */
  pending: PendingEntriesApi;
}) {
  // Engine's vPoint move threshold — the stored points' entry-guard reference.
  const engineMovePct = dashboard.movePct;
  const live = useLiveKlines({ interval, market, symbol });
  const chartBoxRef = useRef<HTMLDivElement>(null);
  // The chart box takes whatever height the toolbar and position rows leave.
  const height = useElementHeight(chartBoxRef, 600);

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
  // Markers carry max excursions; the newest point's run to the live mark,
  // so this follows every tick (a single sweep over the candles).
  const vPointMarkers = useMemo(
    () =>
      vpointExcursions.markers({
        candles: live.candles,
        intervalMs: live.intervalMs,
        moveThresholdPct: vPointSource.mode === "fresh" ? vPointSource.move : engineMovePct,
        points,
      }),
    [engineMovePct, live.candles, live.intervalMs, points, vPointSource],
  );
  const overlays = useChartOverlays({
    candles: closedCandles,
    exchange: "binance",
    indicators,
    marketType: market,
    symbol,
    vPointTimes,
  });
  const markers = useMemo(
    () => (indicators.config.vPoints ? vPointMarkers : []),
    [indicators.config.vPoints, vPointMarkers],
  );
  const chip = STATUS_CHIP[live.status];
  // PROD:LIVE_DRAWINGS — plans and measurements, on the server while signed in.
  const plans = useLiveDrawings(symbol);
  const lastCandle = live.candles.at(-1);
  const priceDecimals = useMemo(
    () => computePricePrecision({ data: live.candles }),
    // Decimals only depend on the newest candles' tick size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closedKey],
  );
  const [placing, setPlacing] = useState<TradePlanSide | null>(null);
  const [measuring, setMeasuring] = useState(false);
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
  // PROD:MANUAL_ALERT_RULES — the operator's own rules for this coin.
  const [alertsOpen, setAlertsOpen] = useState(false);
  const activeRules = alerts.draft?.rules.filter((rule) => rule.on && rule.symbol === symbol).length ?? 0;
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
    const { band: _band, locked: _locked, tag: _tag, ...drawing } = tradePlan.fromPending({
      ...entry,
      band: pendingEntry.band(entry),
    });
    plans.add({ ...drawing, id: `d${entry.id}` });
    setNotice(`${symbol} entry disarmed. Its drawing is back for you to edit or arm again.`);
  };
  const placePlan = (point: TradePlanPoint, stepMs: number) => {
    if (!placing) return;
    // A new drawing is always shown, even while plans are hidden.
    indicators.setPlan(true);
    plans.add(tradePlan.create({ price: point.price, side: placing, stepMs, t: point.t }));
    setPlacing(null);
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1, height: "100%", minHeight: 0 }}>
      <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
        {controls}
        <IndicatorsMenu hasVPoints indicators={indicators} />
        <TradePlanButtons
          disabled={!lastCandle}
          onPlacingChange={(side) => {
            setPlacing(side);
            if (side) setMeasuring(false);
          }}
          placing={placing}
        />
        <Tooltip
          arrow
          title="Measure: click a first point, then a second, to see the price change, its percent, and the bars and time between them. It stays on the chart and is saved with your drawings: click it to drag its ends or the box, or to delete it. Shift+click measures at any time without saving; the next click or Esc clears that one."
        >
          <Button
            color={measuring ? "primary" : "inherit"}
            disabled={!lastCandle}
            onClick={() => {
              setMeasuring(!measuring);
              setPlacing(null);
            }}
            size="small"
            startIcon={<StraightenIcon fontSize="small" />}
            sx={{ height: 34, textTransform: "none" }}
            variant={measuring ? "contained" : "outlined"}
          >
            Measure
          </Button>
        </Tooltip>
        {dashboard.state && (
          <Badge badgeContent={activeRules} color="primary">
            <Button
              onClick={() => setAlertsOpen(true)}
              size="small"
              startIcon={<NotificationsNoneIcon fontSize="small" />}
              sx={{ height: 34, textTransform: "none" }}
              title="Your alert rules for this coin: get a message when your own indicator conditions turn true"
              variant="outlined"
            >
              Alerts
            </Button>
          </Badge>
        )}
        <Chip color={chip.color} label={chip.label} size="small" variant="outlined" />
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
          onNearLeftEdge={live.loadOlder}
          onPlaceTradePlan={placePlan}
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
          overlayLines={overlays.overlayLines}
          measures={plans.measures}
          measuring={measuring}
          onMeasuresChange={plans.setMeasures}
          onMeasuringChange={setMeasuring}
          placingTradePlan={Boolean(placing)}
          selectedTradePlanId={plans.selectedId}
          tradePlans={indicators.config.plan ? drawnPlans : undefined}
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
        <PositionRulesDialog
          accountName={positionPlans.active.accountName}
          accountTrading={activeAccount.trading}
          busy={positionPlans.busy}
          error={positionPlans.error}
          isLive={dashboard.state?.activeMode === "live"}
          key={positionPlans.active.mode.id}
          movePct={engineMovePct}
          onClose={positionPlans.cancel}
          onSave={(trading, exitOnNextVPoint) => void positionPlans.saveRules(trading, exitOnNextVPoint)}
          position={positionPlans.active.position}
          spendableUsdt={
            dashboard.state?.accountSummaries.find((summary) => summary.slug === activeAccount.slug)?.balances
              .spendableQuoteAsset ?? 0
          }
        />
      )}
      <AlertsDialog
        alerts={alerts}
        chart={{ config: indicators.config, interval }}
        coins={dashboard.coins}
        onClose={() => setAlertsOpen(false)}
        onShowOnChart={(defs) => {
          indicators.addFromDefs(defs);
          setNotice("Alert indicators added to the chart.");
        }}
        open={alertsOpen}
        symbol={symbol}
      />
      <Snackbar autoHideDuration={8000} onClose={() => setNotice(null)} open={Boolean(notice)}>
        <Alert onClose={() => setNotice(null)} severity="success" variant="filled">
          {notice}
        </Alert>
      </Snackbar>
    </Box>
  );
}
