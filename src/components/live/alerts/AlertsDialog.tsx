"use client";

import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import { Alert, Box, Button, Chip, Divider, Tooltip, Typography } from "@mui/material";
import { useState } from "react";

import DialogBlur from "@/components/ui/DialogBlur";
import type { FeatureIndicatorDefs } from "@/lib/features/indicators";
import indicators from "@/lib/features/indicators";
import alertRules from "@/lib/system/alerts/rules";
import type { ManualAlertConfig } from "@/lib/system/alerts/types";
import chartIndicators, { type ChartIndicatorsConfig } from "@/lib/system/utils/ui/chart-indicators";

import AlertIndicators from "./AlertIndicators";
import AlertRulesPanel from "./AlertRulesPanel";
import AlertVPointSource from "./AlertVPointSource";
import type { AlertsApi } from "./useAlerts";

interface ChartSource {
  config: ChartIndicatorsConfig;
  interval: string;
}

/** A chart on the page: its coin and timeframe. */
interface PageChart {
  symbol: string;
  interval: string;
}

/**
 * The draft with the chart's visible indicators added, plus the chart's
 * Volatility Points source while its markers are shown, and what happened
 * in words. `next` is undefined when nothing changed.
 */
function importFromChart(draft: ManualAlertConfig, chart: ChartSource): { next?: ManualAlertConfig; note: string } {
  const { added, skipped } = chartIndicators.toInstances(chart.config, chart.interval, draft.indicators);
  const chartVp = chart.config.vPoints
    ? chart.config.vPointSource.mode === "fresh"
      ? { mode: "fresh" as const, move: chart.config.vPointSource.move, retrace: chart.config.vPointSource.retrace }
      : undefined
    : draft.vp;
  const vpChanged = JSON.stringify(chartVp ?? null) !== JSON.stringify(draft.vp ?? null);
  const { vp: _vp, ...rest } = draft;
  return {
    next:
      added.length > 0 || vpChanged
        ? { ...rest, indicators: [...draft.indicators, ...added], ...(chartVp ? { vp: chartVp } : {}) }
        : undefined,
    note: [
      added.length > 0 ? `Added ${added.length} from the chart.` : "No new indicators to add from the chart.",
      vpChanged && `Volatility points now ${chartVp ? chartIndicators.vPointSource.label(chartVp) : "use the engine's stored points"}.`,
      ...skipped.map((reason) => `Skipped ${reason}.`),
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/** How many rules read each indicator id. */
function indicatorUsage(config: ManualAlertConfig): Record<string, number> {
  const usage: Record<string, number> = {};
  for (const rule of config.rules) {
    for (const id of alertRules.indicatorIds(rule)) usage[id] = (usage[id] ?? 0) + 1;
  }
  return usage;
}

/** "Telegram and Email" */
function channelNames(channels: string[]): string {
  return channels.map((channel) => channel.charAt(0).toUpperCase() + channel.slice(1)).join(" and ");
}

/** Save and Discard, or the question asked when closing with unsaved edits. */
function SaveBar({
  alerts,
  asking,
  onKeepEditing,
  onClose,
}: {
  alerts: AlertsApi;
  /** The operator tried to close with unsaved edits. */
  asking: boolean;
  onKeepEditing: () => void;
  onClose: () => void;
}) {
  const idle = !alerts.dirty || alerts.saving;
  const saveLabel = alerts.saving ? "Saving…" : asking ? "Save and close" : "Save";
  return (
    <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
      <Typography color={alerts.error ? "error" : asking ? "warning.main" : "text.secondary"} sx={{ flex: 1, minWidth: 200 }} variant="body2">
        {alerts.error ??
          (asking
            ? "You have unsaved changes. Save them before closing?"
            : alerts.dirty
              ? "Unsaved changes. Rules keep running from the saved version until you save."
              : "All changes saved.")}
      </Typography>
      {asking && <Button onClick={onKeepEditing}>Keep editing</Button>}
      <Button
        color={asking ? "error" : "primary"}
        disabled={idle}
        onClick={() => {
          alerts.reset();
          if (asking) onClose();
        }}
      >
        {asking ? "Discard and close" : "Discard"}
      </Button>
      <Button
        disabled={idle}
        onClick={async () => {
          const ok = await alerts.save();
          if (ok && asking) onClose();
        }}
        variant="contained"
      >
        {saveLabel}
      </Button>
    </Box>
  );
}

/**
 * `/live` Alerts dialog, opened from the page's top bar: rules on the left,
 * and on the right what every rule shares — the alert indicator list and the
 * volatility point source. Any coin can be picked; it opens on the first
 * chart's coin. Rules only send a notification with a suggested plan;
 * nothing here ever opens a trade.
 */
export default function AlertsDialog({
  open,
  charts,
  config,
  coins,
  alerts,
  onClose,
  onShowOnChart,
}: {
  open: boolean;
  /** The charts on the page; their coins are always offered, the first is shown first. */
  charts: PageChart[];
  /** The page's indicator stack — the source of "Import from chart". */
  config: ChartIndicatorsConfig;
  /** Coin suggestions for the coin picker and for copying a rule. */
  coins: string[];
  alerts: AlertsApi;
  onClose: () => void;
  onShowOnChart: (defs: FeatureIndicatorDefs) => void;
}) {
  const { draft } = alerts;
  const [picked, setPicked] = useState<string | null>(null);
  const coin = picked ?? charts[0]?.symbol ?? coins[0] ?? "BTC";
  // Indicators that follow the candles take the timeframe of the coin's chart, else the first chart's.
  const chart: ChartSource = {
    config,
    interval: (charts.find((item) => item.symbol === coin) ?? charts[0])?.interval ?? "5m",
  };
  const [fullscreen, setFullscreen] = useState(false);
  const [closing, setClosing] = useState(false);
  const asking = closing && alerts.dirty;
  const close = () => {
    setClosing(false);
    onClose();
  };
  // Fixed height: the two columns scroll on their own and Save stays in view.
  const height = { sm: fullscreen ? "calc(100dvh - 64px)" : "calc(100dvh - 150px)", xs: "calc(100dvh - 64px)" };
  // Side by side from `lg`, each scrolling on its own; stacked in one scroll below that.
  const column = { minHeight: { lg: 0 }, overflowY: { lg: "auto" }, pr: 0.5 } as const;

  return (
    <DialogBlur
      fullscreenToggle={{ active: fullscreen, onToggle: () => setFullscreen((current) => !current) }}
      maxWidth="lg"
      onClose={() => (alerts.dirty ? setClosing(true) : close())}
      open={open}
      title="Alerts"
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, height, minHeight: 360, p: 1 }}>
        <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
          <Typography color="text.secondary" sx={{ flex: 1, minWidth: 240 }} variant="body2">
            Checked every minute on closed candles, also while automatic trading is off. An alert only notifies you.
          </Typography>
          {alerts.channels && alerts.channels.length > 0 && (
            <Tooltip arrow title="Alerts are sent to these channels. Change them in Settings → Notification, under Manual Alert.">
              <Chip
                icon={<NotificationsActiveOutlinedIcon />}
                label={`Sent to ${channelNames(alerts.channels)}`}
                size="small"
                variant="outlined"
              />
            </Tooltip>
          )}
        </Box>
        {!draft && <Alert severity="info">Sign in to the dashboard to set alerts.</Alert>}
        {draft && alerts.channels?.length === 0 && (
          <Alert severity="warning">
            No message will be sent. The Manual Alert type is off for every channel: turn it on in Settings → Notification.
          </Alert>
        )}
        {draft && (
          <>
            <Box
              sx={{
                alignContent: "start",
                display: "grid",
                flex: 1,
                gap: 2,
                gridAutoRows: { lg: "minmax(0, 1fr)", xs: "max-content" },
                gridTemplateColumns: { lg: "minmax(0, 1fr) 400px", xs: "minmax(0, 1fr)" },
                minHeight: 0,
                overflowY: { lg: "hidden", xs: "auto" },
              }}
            >
              <Box sx={column}>
                <AlertRulesPanel
                  alerts={alerts}
                  charted={charts.map((item) => item.symbol)}
                  coin={coin}
                  coins={coins}
                  onCoinChange={setPicked}
                />
              </Box>
              <Box sx={column}>
                <Box sx={{ bgcolor: "action.hover", borderRadius: 2, display: "grid", gap: 2, p: 1.5 }}>
                  <Typography color="text.secondary" sx={{ letterSpacing: 0.6, lineHeight: 1.2 }} variant="overline">
                    Shared by every rule
                  </Typography>
                  <AlertIndicators
                    list={draft.indicators}
                    onChange={(update) => alerts.change((current) => ({ ...current, indicators: update(current.indicators) }))}
                    onImportFromChart={() => {
                      const { next, note } = importFromChart(draft, chart);
                      if (next) alerts.change(() => next);
                      return note;
                    }}
                    onShowOnChart={() => onShowOnChart(indicators.config.defs(draft.indicators))}
                    usage={indicatorUsage(draft)}
                  />
                  <Divider />
                  <AlertVPointSource
                    onChange={(vp) => alerts.change(({ vp: _vp, ...current }) => ({ ...current, ...(vp ? { vp } : {}) }))}
                    source={draft.vp}
                  />
                </Box>
              </Box>
            </Box>
            <Divider />
            <SaveBar alerts={alerts} asking={asking} onClose={close} onKeepEditing={() => setClosing(false)} />
          </>
        )}
      </Box>
    </DialogBlur>
  );
}
