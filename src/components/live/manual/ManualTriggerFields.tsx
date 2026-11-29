"use client";

import { Box, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";

import type { PositionDirection } from "@/lib/system/trading/types";

/** When the position opens: right away, or later at the drawn price. */
export type ManualEntryWhen = "now" | "armed";

/** Raw trigger inputs of an armed entry; numbers stay text until the draft is built. */
export interface ManualTriggerForm {
  entry: string;
  /** Tolerance on the profit side of the entry price, percent. */
  favorPct: string;
  /** Tolerance on the adverse side of the entry price, percent. */
  adversePct: string;
}

const NUMBER_PROPS = { htmlInput: { inputMode: "decimal" as const } };

/** UTC, matching the chart's time axis. */
function time(ms: number): string {
  return new Date(ms).toLocaleString([], { dateStyle: "short", timeStyle: "short", timeZone: "UTC" });
}

/**
 * Chooses between entering now and arming a pending entry, and for an armed
 * one the trigger: the entry price and how far on each side of it the price
 * may be when the once-a-minute check sees it.
 */
export default function ManualTriggerFields({
  when,
  trigger,
  direction,
  band,
  window,
  decimals,
  onWhenChange,
  onChange,
}: {
  when: ManualEntryWhen;
  trigger: ManualTriggerForm;
  direction: PositionDirection;
  /** Resulting trigger area as prices; undefined while the inputs are incomplete. */
  band: { low: number; high: number } | undefined;
  /** Entry window from the drawing, ms. */
  window: { from: number; to: number };
  decimals: number;
  onWhenChange: (when: ManualEntryWhen) => void;
  onChange: (patch: Partial<ManualTriggerForm>) => void;
}) {
  const text = (key: keyof ManualTriggerForm) => ({
    onChange: (event: { target: { value: string } }) => onChange({ [key]: event.target.value }),
    size: "small" as const,
    slotProps: NUMBER_PROPS,
    value: trigger[key],
  });
  const long = direction === "LONG";

  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      <ToggleButtonGroup
        exclusive
        fullWidth
        onChange={(_, next: ManualEntryWhen | null) => next && onWhenChange(next)}
        size="small"
        value={when}
      >
        <ToggleButton value="now">Enter now, at the market price</ToggleButton>
        <ToggleButton value="armed">Arm: enter later, at my price</ToggleButton>
      </ToggleButtonGroup>

      {when === "armed" && (
        <>
          <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "1fr 1fr 1fr" }}>
            <TextField {...text("entry")} label="Entry price" />
            <TextField
              {...text("favorPct")}
              label="Profit side, %"
              title={`How far ${long ? "above" : "below"} the entry price the price may be and still trigger`}
            />
            <TextField
              {...text("adversePct")}
              label="Adverse side, %"
              title={`How far ${long ? "below" : "above"} the entry price the price may be and still trigger`}
            />
          </Box>
          <Typography color="text.secondary" variant="caption">
            {band
              ? `Opens when the price is between ${band.low.toFixed(decimals)} and ${band.high.toFixed(decimals)}, from ${time(window.from)} until ${time(window.to)} UTC — the box you drew. `
              : "Fill in the entry price and the two tolerances. "}
            For a {long ? "long" : "short"}, the profit side is {long ? "above" : "below"} the entry price and the adverse
            side is {long ? "below" : "above"} it. The price is checked once a minute, so a wider area is less likely to be
            missed; if the window ends first, the entry expires.
          </Typography>
        </>
      )}
    </Box>
  );
}
