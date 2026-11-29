"use client";

import CloseIcon from "@mui/icons-material/Close";
import { Box, Chip, IconButton, Paper, Typography } from "@mui/material";
import { useState } from "react";

import type { PendingEntry, PendingEntryStatus } from "@/lib/system/trading/pending-entry";

/** Ended entries stay listed this long, so a refusal is not missed. */
const SHOW_ENDED_MS = 24 * 3_600_000;
const STORAGE_KEY = "precision:live-pending-dismissed:v1";
/** Dismissed ids kept; older ones no longer matter after a day. */
const KEEP_DISMISSED = 100;

/** An entry that ended without opening a position. */
type Missed = Exclude<PendingEntryStatus, "waiting" | "filled">;

const STATUS_CHIP: Record<Missed, { label: string; color: "error" | "default" }> = {
  cancelled: { color: "default", label: "Cancelled" },
  expired: { color: "default", label: "Expired" },
  refused: { color: "error", label: "Refused" },
};

function readDismissed(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The charted coin's pending entries that ended without a position in the
 * last day — refused, expired or cancelled — each with the reason, until
 * dismissed. Waiting entries are the ARMED drawings on the chart, and a
 * filled one is its position's drawing, so neither is listed here.
 */
export default function LivePendingEntries({
  entries,
  nameOf,
  decimals,
  now,
}: {
  /** Entries of the charted coin. */
  entries: PendingEntry[];
  nameOf: (accountSlug: string) => string;
  decimals: number;
  /** Chart time, ms. */
  now: number;
}) {
  const [dismissed, setDismissed] = useState(readDismissed);
  const dismiss = (id: string) => {
    const next = [...dismissed, id].slice(-KEEP_DISMISSED);
    setDismissed(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable — it stays dismissed until the page reloads.
    }
  };
  const shown = entries.filter(
    (entry) =>
      entry.status !== "waiting" &&
      entry.status !== "filled" &&
      now - (entry.doneAt ?? 0) < SHOW_ENDED_MS &&
      !dismissed.includes(entry.id),
  );
  if (shown.length === 0) return null;

  return (
    <Paper sx={{ display: "grid", gap: 0.5, px: 1.5, py: 0.5 }} variant="outlined">
      {shown.map((entry) => {
        const chip = STATUS_CHIP[entry.status as Missed];
        return (
          <Box key={entry.id} sx={{ alignItems: "center", columnGap: 1.5, display: "flex", flexWrap: "wrap" }}>
            <Chip color={chip.color} label={chip.label} size="small" />
            <Typography fontWeight={700} variant="body2">
              {entry.dir} · {nameOf(entry.account)}
            </Typography>
            <Typography sx={{ fontVariantNumeric: "tabular-nums" }} variant="body2">
              ${entry.marginUsdt} × {entry.leverage} at {entry.entry.toFixed(decimals)}
            </Typography>
            <Typography color="text.secondary" sx={{ flex: 1, minWidth: 160 }} variant="body2">
              {entry.msg}
            </Typography>
            <IconButton onClick={() => dismiss(entry.id)} size="small" title="Dismiss">
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>
        );
      })}
    </Paper>
  );
}
