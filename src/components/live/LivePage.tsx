"use client";

import CloseFullscreenIcon from "@mui/icons-material/CloseFullscreen";
import OpenInFullIcon from "@mui/icons-material/OpenInFull";
import { Box, Chip, IconButton, MenuItem, Paper, Select, Tooltip, Typography } from "@mui/material";
import { useRef, useState, useSyncExternalStore } from "react";

import { useChartIndicators } from "@/components/charts/indicators/useChartIndicators";
import { useFillHeight } from "@/components/charts/useFillHeight";
import DarkToggle from "@/components/ui/DarkToggle";
import SidebarButton from "@/components/ui/SidebarButton";
import type { IntervalKlines } from "@/lib/exchange";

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

/** The saved grid; an alert link (`/live?symbol=SOL…`) names the first chart's coin. */
function readLayout(): LiveLayout {
  const linked = normalizeCoin(new URLSearchParams(window.location.search).get("symbol") ?? "");
  return liveLayout.read(LIVE_INTERVALS, linked);
}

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
  const [chosen, setChosen] = useState<LiveLayout | null>(null);
  const layout = chosen ?? (mounted ? readLayout() : null);
  /** Index of the chart shown alone, when one is maximized. */
  const [maximized, setMaximized] = useState<number | null>(null);
  const dashboard = useLiveDashboard();
  const mode = dashboard.state?.activeMode;
  // One instance for the whole page, so every chart edits the same stack,
  // the same alert draft and the same pending list.
  const indicators = useChartIndicators();
  const alerts = useAlerts();
  const pending = usePendingEntries();
  const gridRef = useRef<HTMLDivElement>(null);
  const gridHeight = useFillHeight(gridRef, { enabled: true, fallback: 700, min: 360, reserve: 8 });

  const change = (update: (current: LiveLayout) => LiveLayout) =>
    setChosen((current) => {
      const next = update(current ?? readLayout());
      liveLayout.write(next);
      return next;
    });
  const updatePane = (index: number, patch: Partial<LiveSelection>) => {
    change((current) => ({
      ...current,
      panes: current.panes.map((pane, i) => (i === index ? { ...pane, ...patch } : pane)),
    }));
    // The address stops naming a coin once the operator picks one.
    if (patch.symbol && window.location.search) {
      window.history.replaceState(window.history.state, "", window.location.pathname);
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
              alerts={alerts}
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
    </Box>
  );
}
