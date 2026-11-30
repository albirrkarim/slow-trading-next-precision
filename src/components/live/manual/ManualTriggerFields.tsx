"use client";

import { Box, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";

import SettingsInfoField from "@/components/settings/Components/SettingsInfoField";
import type { PositionDirection } from "@/lib/system/trading/types";

import { AlertTitle } from "../alerts/AlertHelp";
import ManualModeChip from "./ManualModeChip";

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

const WHEN_INFO: Record<ManualEntryWhen, string> = {
  armed:
    "Saved on the server, so it waits with the browser closed. It opens once, as a market order, when the once-a-minute check finds the price inside the trigger area during the window — the box you drew. If the window ends first, the entry expires. When it triggers, the engine checks balance, the open-position limit, the daily PnL stop and Black Swan; if it refuses, you get a message with the reason.",
  now: "A market order at the current price, right away. The engine recalculates price, quantity, fees and reserve at execution.",
};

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
  isLive,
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
  /** The engine's mode, shown beside the heading. */
  isLive: boolean;
  onWhenChange: (when: ManualEntryWhen) => void;
  onChange: (patch: Partial<ManualTriggerForm>) => void;
}) {
  const text = (key: keyof ManualTriggerForm) => ({
    fullWidth: true,
    onChange: (event: { target: { value: string } }) => onChange({ [key]: event.target.value }),
    size: "small" as const,
    slotProps: NUMBER_PROPS,
    value: trigger[key],
  });
  const long = direction === "LONG";
  const side = long ? "long" : "short";
  const armed = when === "armed";
  const mode = isLive ? "live" : "sandbox";
  const modeInfo = `${
    isLive
      ? "Live: this places a real order on the exchange with the selected account."
      : "Sandbox: a simulated position. No order is sent and no money moves."
  } The form always follows the engine's mode.${
    armed ? ` An armed entry only ever opens in ${mode}: if the engine switches mode first, it is cancelled.` : ""
  }`;

  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      <Box sx={{ alignItems: "center", display: "flex", justifyContent: "space-between" }}>
        <AlertTitle info={WHEN_INFO[when]} variant="overline">
          Entry
        </AlertTitle>
        <ManualModeChip info={modeInfo} isLive={isLive} />
      </Box>
      <ToggleButtonGroup
        exclusive
        fullWidth
        onChange={(_, next: ManualEntryWhen | null) => next && onWhenChange(next)}
        size="small"
        value={when}
      >
        <ToggleButton value="now">Enter now</ToggleButton>
        <ToggleButton value="armed">Arm at my price</ToggleButton>
      </ToggleButtonGroup>

      {armed && (
        <>
          <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
            <SettingsInfoField
              {...text("entry")}
              info="The price you want to enter at, from your drawing. The trigger area is set around it by the two tolerances."
              label="Entry price"
            />
            <SettingsInfoField
              {...text("favorPct")}
              info={`How far ${long ? "above" : "below"} the entry price the price may be and still trigger: the side where a ${side} is already in profit. The price is checked once a minute, so a wider area is less likely to be missed.`}
              label="Profit side, %"
            />
            <SettingsInfoField
              {...text("adversePct")}
              info={`How far ${long ? "below" : "above"} the entry price the price may be and still trigger: the side where a ${side} starts at a loss. The price is checked once a minute, so a wider area is less likely to be missed.`}
              label="Adverse side, %"
            />
          </Box>
          <Typography color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums", mt: -0.5 }} variant="caption">
            {band
              ? `Triggers at ${band.low.toFixed(decimals)} – ${band.high.toFixed(decimals)} · ${time(window.from)} → ${time(window.to)} UTC`
              : "Fill in the entry price and both tolerances."}
          </Typography>
        </>
      )}
    </Box>
  );
}
