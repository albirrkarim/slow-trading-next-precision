"use client";

import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import { Box, Button, IconButton, Paper, Tooltip, Typography } from "@mui/material";
import { useEffect } from "react";

import tradePlan from "@/lib/system/utils/ui/trade-plan";

import { LevelRow } from "../TradePlanPanel";
import type { PositionPlansApi } from "./usePositionPlans";

const GAIN = "#26a69a";
const LOSS = "#ef5350";
/** The take-profit retrace line, as on the chart. */
const RETRACE = "#ab47bc";
/** Bottom left: a position's box sits at the chart's right edge, around now. */
const PANEL_SX = { bottom: 40, display: "grid", gap: 0.5, left: 8, maxWidth: "calc(100% - 16px)", p: 1, position: "absolute", width: 288, zIndex: 3 } as const;

/** UTC, matching the chart's time axis. */
function time(ms: number): string {
  return new Date(ms).toLocaleString([], { dateStyle: "short", timeStyle: "short", timeZone: "UTC" });
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Box>
      <Button onClick={onClick} size="small" startIcon={<AddIcon />} sx={{ textTransform: "none" }}>
        {label}
      </Button>
    </Box>
  );
}

/**
 * Floating panel for the position whose drawing is being acted on: the
 * levels while its plan is edited by dragging, or the question before it is
 * closed at market.
 */
export default function PositionPlanPanel({
  api,
  decimals,
  isLive,
}: {
  api: PositionPlansApi;
  decimals: number;
  /** The engine trades for real: a close is a real order. */
  isLive: boolean;
}) {
  const { active, cancel } = api;
  useEffect(() => {
    if (!active) return () => {};
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, cancel]);

  // Details and rules open in their own dialogs.
  if (!active || active.mode.kind === "info" || active.mode.kind === "rules") return null;
  const { accountName, invalid, mode, position } = active;
  const title = `${position.direction} · ${accountName}`;
  const titleColor = position.direction === "LONG" ? GAIN : LOSS;
  const header = (text: string) => (
    <Box sx={{ alignItems: "center", display: "flex" }}>
      <Typography fontWeight={700} sx={{ color: titleColor, flex: 1 }} variant="body2">
        {text}
      </Typography>
      <Tooltip title="Cancel (Esc)">
        <IconButton onClick={cancel} size="small" sx={{ p: 0.5, "& svg": { fontSize: 17 } }}>
          <CloseIcon />
        </IconButton>
      </Tooltip>
    </Box>
  );

  if (mode.kind === "close") {
    const net = position.pnl.netUsdt ?? 0;
    return (
      <Paper elevation={6} sx={PANEL_SX}>
        {header(`Close ${title}?`)}
        <Typography variant="caption">
          Closes the whole position at the market price.
          {isLive ? " This sends a real order to the exchange." : " Sandbox: no order is sent."}
        </Typography>
        <Typography sx={{ color: net > 0 ? GAIN : net < 0 ? LOSS : undefined, fontVariantNumeric: "tabular-nums" }} variant="caption">
          PnL at the last check: {net < 0 ? "−" : net > 0 ? "+" : ""}${Math.abs(net).toFixed(2)} ({(position.pnl.netPct ?? 0).toFixed(2)}%)
        </Typography>
        {api.error && (
          <Typography color="error" variant="caption">
            {api.error}
          </Typography>
        )}
        <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end", mt: 0.5 }}>
          <Button disabled={api.busy} onClick={cancel} size="small" sx={{ textTransform: "none" }}>
            Keep it open
          </Button>
          <Button color="error" disabled={api.busy} onClick={() => void api.close()} size="small" sx={{ textTransform: "none" }} variant="contained">
            {api.busy ? "Closing…" : "Close position"}
          </Button>
        </Box>
      </Paper>
    );
  }

  const { draft } = mode;
  return (
    <Paper elevation={6} sx={PANEL_SX}>
      {header(`Edit ${title}`)}
      <Typography color="text.secondary" variant="caption">
        Drag the TP, TP retrace and SL lines and the box&apos;s right edge (the timeout) on the chart. The entry does not move.
      </Typography>
      {draft.tp.length > 0 ? (
        <LevelRow
          color={GAIN}
          decimals={decimals}
          kind="tp"
          label="TP"
          onRemove={() => api.change((plan) => ({ ...plan, tp: [] }))}
          plan={draft}
          price={draft.tp[0]}
        />
      ) : (
        <AddButton label="Add a take profit" onClick={() => api.add("tp")} />
      )}
      {draft.retrace !== undefined ? (
        <Box sx={{ display: "grid", gap: 0.25 }}>
          <LevelRow
            color={RETRACE}
            decimals={decimals}
            kind="retrace"
            label="TP ret."
            onRemove={() => api.change(({ retrace: _retrace, retraceArmed: _armed, ...plan }) => plan)}
            plan={draft}
            price={draft.retrace}
          />
          <Typography color="text.secondary" variant="caption">
            {draft.retraceArmed
              ? "Armed: a move back to this line or worse closes the position."
              : "Once the price has been past this line on the profit side, a move back to it or worse closes the position."}
          </Typography>
        </Box>
      ) : (
        <AddButton label="Add a TP retrace line" onClick={() => api.add("retrace")} />
      )}
      <LevelRow color="text.secondary" decimals={decimals} kind="entry" label="Entry" plan={draft} price={draft.entry} />
      {!draft.noSl ? (
        <LevelRow
          color={LOSS}
          decimals={decimals}
          kind="sl"
          label="SL"
          onRemove={() => api.change((plan) => ({ ...plan, noSl: true, sl: plan.entry }))}
          plan={draft}
          price={draft.sl}
        />
      ) : (
        <AddButton label="Add a stop loss" onClick={() => api.add("sl")} />
      )}
      {!draft.noEnd ? (
        <Box sx={{ alignItems: "center", display: "flex", gap: 0.5 }}>
          <Typography color="text.secondary" sx={{ flex: 1 }} variant="caption">
            Timeout {time(draft.end)} UTC ({tradePlan.formatSpan(draft.end - draft.t)} after the open)
          </Typography>
          <IconButton
            onClick={() => api.change((plan) => ({ ...plan, noEnd: true }))}
            size="small"
            sx={{ p: 0.25, "& svg": { fontSize: 14 } }}
            title="Remove the timeout"
          >
            <CloseIcon />
          </IconButton>
        </Box>
      ) : (
        <AddButton label="Add a timeout" onClick={() => api.add("end")} />
      )}
      {(invalid ?? api.error) && (
        <Typography color="error" variant="caption">
          {invalid ?? api.error}
        </Typography>
      )}
      <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end", mt: 0.5 }}>
        <Button disabled={api.busy} onClick={cancel} size="small" sx={{ textTransform: "none" }}>
          Cancel
        </Button>
        <Button
          disabled={api.busy || Boolean(invalid)}
          onClick={() => void api.save()}
          size="small"
          sx={{ textTransform: "none" }}
          variant="contained"
        >
          {api.busy ? "Saving…" : "Save changes"}
        </Button>
      </Box>
    </Paper>
  );
}
