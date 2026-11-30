"use client";

import CloseFullscreenIcon from "@mui/icons-material/CloseFullscreen";
import NotificationsNoneIcon from "@mui/icons-material/NotificationsNone";
import OpenInFullIcon from "@mui/icons-material/OpenInFull";
import {
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  IconButton,
  MenuItem,
  Paper,
  Select,
  Snackbar,
  Tooltip,
  Typography,
} from "@mui/material";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useChartIndicators } from "@/components/charts/indicators/useChartIndicators";
import layoutStore from "@/components/charts/layout-store";
import { useFillHeight } from "@/components/charts/useFillHeight";
import DarkToggle from "@/components/ui/DarkToggle";
import SidebarButton from "@/components/ui/SidebarButton";
import type { IntervalKlines } from "@/lib/exchange";

import AlertsDialog from "./alerts/AlertsDialog";
import { useAlerts } from "./alerts/useAlerts";
import type { LiveMarket } from "./binanceLiveSocket";
import CoinPicker from "./CoinPicker";
import LayoutPicker from "./LayoutPicker";
import liveLayout, { type LiveLayout, type LiveSelection } from "./live-layout";
import LiveChart from "./LiveChart";
import { usePendingEntries } from "./manual/usePendingEntries";
import { normalizeCoin, useLiveDashboard } from "./useLiveDashboard";
import { LIVE_INTERVALS } from "./useLiveKlines";

const SELECT_SX = { fontSize: "0.875rem", height: 34, minWidth: 88 } as const;

/** The coin an alert link (`/live?symbol=SOL…`) names, shown on the first chart until a coin is picked. */
function linkedCoin(): string {
  return normalizeCoin(new URLSearchParams(window.location.search).get("symbol") ?? "");
}

const selectGrid = () => layoutStore.snapshot().grid;
const noGrid = () => null;

/** False during SSR and hydration, true after — storage is client-only. */
function useMounted(): boolean {
  return useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
}

/**
 * `/live` — TradingView-style live charts in a grid. Each chart has its own
 * coin, market and timeframe; indicators, alerts and pending entries are
 * shared by all of them.
 */
export default function LivePage() {
  const mounted = useMounted();
  // PROD:LAYOUT_STORAGE — the grid is saved with the chart workspace (prod/layout.json).
  const stored = useSyncExternalStore(layoutStore.subscribe, selectGrid, noGrid);
  /** Bumped when the address stops naming a coin, so the first chart shows the stored one. */
  const [linkVersion, setLinkVersion] = useState(0);
  const layout = useMemo(
    () => (mounted ? liveLayout.fromStored(stored, LIVE_INTERVALS, linkedCoin()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mounted, stored, linkVersion],
  );
  /** Index of the chart shown alone, when one is maximized. */
  const [maximized, setMaximized] = useState<number | null>(null);
  const dashboard = useLiveDashboard();
  const mode = dashboard.state?.activeMode;
  // One instance for the whole page, so every chart edits the same stack,
  // the same alert draft and the same pending list.
  const indicators = useChartIndicators();
  const alerts = useAlerts();
  const pending = usePendingEntries();
  // PROD:MANUAL_ALERT_RULES — one Alerts dialog for the page, any coin.
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const activeRules = alerts.draft?.rules.filter((rule) => rule.on).length ?? 0;
  const gridRef = useRef<HTMLDivElement>(null);
  const gridHeight = useFillHeight(gridRef, { enabled: true, fallback: 700, min: 360, reserve: 8 });

  const change = (update: (current: LiveLayout) => LiveLayout) => {
    if (layout) layoutStore.grid.set(liveLayout.toStored(update(layout)));
  };
  const updatePane = (index: number, patch: Partial<LiveSelection>) => {
    change((current) => ({
      ...current,
      panes: current.panes.map((pane, i) => (i === index ? { ...pane, ...patch } : pane)),
    }));
    // The address stops naming a coin once the operator picks one.
    if (patch.symbol && window.location.search) {
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setLinkVersion((version) => version + 1);
    }
  };

  const count = layout ? layout.columns * layout.rows : 0;
  const alone = maximized !== null && maximized < count ? maximized : null;
  const shown = layout
    ? layout.panes.slice(0, count).map((pane, index) => ({ index, pane })).filter(({ index }) => alone === null || index === alone)
    : [];
  const many = count > 1;

  return (
    <Box sx={{ p: 1 }}>
      <Box sx={{ alignItems: "center", display: "flex", gap: 1, mb: 1 }}>
        <SidebarButton />
        <Typography fontWeight={700} sx={{ flex: 1 }} variant="h6">
          Live Chart
        </Typography>
        {dashboard.state && (
          <Badge badgeContent={activeRules} color="primary">
            <Button
              onClick={() => setAlertsOpen(true)}
              size="small"
              startIcon={<NotificationsNoneIcon fontSize="small" />}
              sx={{ height: 34, textTransform: "none" }}
              title="Your alert rules, for any coin: get a message when your own indicator conditions turn true. The number is how many rules are on."
              variant="outlined"
            >
              Alerts
            </Button>
          </Badge>
        )}
        {layout && (
          <LayoutPicker
            columns={layout.columns}
            onChange={(columns, rows) => {
              setMaximized(null);
              change((current) => liveLayout.resize(current, columns, rows, dashboard.coins));
            }}
            rows={layout.rows}
          />
        )}
        {mode && (
          <Tooltip
            title={
              mode === "live"
                ? "The engine trades for real. A position opened here is a real exchange order."
                : "The engine simulates. A position opened here is simulated; no money moves."
            }
          >
            <Chip color={mode === "live" ? "error" : "default"} label={mode === "live" ? "LIVE" : "Sandbox"} size="small" />
          </Tooltip>
        )}
        <DarkToggle />
      </Box>
      <Box
        ref={gridRef}
        sx={{
          display: "grid",
          gap: 1,
          gridTemplateColumns: `repeat(${alone === null && layout ? layout.columns : 1}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${alone === null && layout ? layout.rows : 1}, minmax(0, 1fr))`,
          height: gridHeight,
        }}
      >
        {shown.map(({ index, pane }) => (
          <Paper
            key={index}
            sx={{ minHeight: 0, minWidth: 0, ...(many ? { p: 0.75 } : { border: 0, bgcolor: "transparent" }) }}
            variant="outlined"
          >
            <LiveChart
              actions={
                many && (
                  <Tooltip title={alone === null ? "Show this chart alone" : "Back to the grid"}>
                    <IconButton onClick={() => setMaximized(alone === null ? index : null)} size="small">
                      {alone === null ? <OpenInFullIcon fontSize="small" /> : <CloseFullscreenIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                )
              }
              axisCollapsed={pane.axisCollapsed}
              onAxisCollapsedChange={(axisCollapsed) => updatePane(index, { axisCollapsed })}
              controls={
                <>
                  <CoinPicker
                    onChange={(symbol) => updatePane(index, { symbol })}
                    options={dashboard.coins}
                    value={pane.symbol}
                  />
                  <Select
                    onChange={(event) => updatePane(index, { market: event.target.value as LiveMarket })}
                    size="small"
                    sx={SELECT_SX}
                    title="Market"
                    value={pane.market}
                  >
                    <MenuItem value="FUTURES">Futures</MenuItem>
                    <MenuItem value="SPOT">Spot</MenuItem>
                  </Select>
                  <Select
                    onChange={(event) => updatePane(index, { interval: event.target.value as IntervalKlines })}
                    size="small"
                    sx={SELECT_SX}
                    title="Interval"
                    value={pane.interval}
                  >
                    {LIVE_INTERVALS.map((interval) => (
                      <MenuItem key={interval} value={interval}>
                        {interval}
                      </MenuItem>
                    ))}
                  </Select>
                </>
              }
              dashboard={dashboard}
              indicators={indicators}
              interval={pane.interval}
              key={`${index}:${pane.symbol}:${pane.interval}:${pane.market}`}
              market={pane.market}
              pending={pending}
              symbol={pane.symbol}
            />
          </Paper>
        ))}
      </Box>
      <AlertsDialog
        alerts={alerts}
        charts={shown.map(({ pane }) => ({ interval: pane.interval, symbol: pane.symbol }))}
        coins={dashboard.coins}
        config={indicators.config}
        onClose={() => setAlertsOpen(false)}
        onShowOnChart={(defs) => {
          indicators.addFromDefs(defs);
          setNotice("Alert indicators added to the charts.");
        }}
        open={alertsOpen}
      />
      <Snackbar autoHideDuration={8000} onClose={() => setNotice(null)} open={Boolean(notice)}>
        <Alert onClose={() => setNotice(null)} severity="success" variant="filled">
          {notice}
        </Alert>
      </Snackbar>
    </Box>
  );
}
