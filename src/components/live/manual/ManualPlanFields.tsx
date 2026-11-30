"use client";

import { Box } from "@mui/material";

import SettingsCheckbox from "@/components/settings/Components/SettingsCheckbox";
import SettingsInfoField from "@/components/settings/Components/SettingsInfoField";

import type { PlanCoinDraft } from "@/lib/system/utils/ui/plan-coin-drafts";

import { AlertTitle } from "../alerts/AlertHelp";
import ManualPlanCoins from "./ManualPlanCoins";

/** The Plan section's raw inputs; numbers stay text until they are sent. */
export interface ManualPlanForm {
  tp: string;
  sl: string;
  /**
   * The TP retrace line. Entry form: percent of price from the fill price.
   * Edit form: the line's price. Blank = none.
   */
  retrace: string;
  /** Hours from now until the position is closed regardless of price; blank = none. */
  timeoutHours: string;
  /** Close on the next volatility point the coin prints, top or bottom. */
  exitOnNextVPoint: boolean;
  /** "Close on a coin" rows. */
  coins: PlanCoinDraft[];
}

const NUMBER_PROPS = { htmlInput: { inputMode: "decimal" as const } };

const CLOSES = "The whole position closes at market once the price reaches this.";
const RETRACE = "Once the price has passed the line, a move back to it or worse closes the whole position at market.";
const VPOINT =
  "The position closes at market as soon as the engine detects a new volatility point on this coin, top or bottom, whatever the PnL. With this on, averaging will not run: the point that would trigger it closes the position first.";

/** Wording that differs between opening a position and editing an open one. */
const TEXT = {
  edit: {
    plan: "Fixed prices and a timeout. The engine closes the whole position at the first one reached. Clear a field to remove it. They can also be dragged on the chart with the position's Move button.",
    retrace: `A fixed price line, usually between the entry and the take profit. ${RETRACE} Changing the price makes the line wait to be passed again. Blank: no line.`,
    retraceLabel: "TP retrace line price",
    sl: `${CLOSES} Blank: no fixed stop loss, so only a stop loss rule, the timeout, the next volatility point or liquidation ends a losing trade.`,
    timeout: "Hours from now until the position is closed at market regardless of price. Blank: no timeout.",
    tp: `${CLOSES} Blank: no fixed take profit.`,
    vPoint: `${VPOINT} Switching it on here counts from the latest point that exists now.`,
  },
  entry: {
    plan: "Fixed prices and a timeout from your drawing. The engine closes the whole position at the first one reached. Leave one blank to skip it.",
    retrace: `Optional. Puts a TP retrace line this many percent of price from your fill price, on the profit side. ${RETRACE} Example: 2 with a take profit 4% away — after the price has moved more than 2% your way, falling back to +2% closes. Percent of price, not of margin. Blank or 0: no line; you can still add one on the open position. Remembered for the next entry.`,
    retraceLabel: "TP retrace line, %",
    sl: `${CLOSES} Blank: no fixed stop loss, so only a stop loss rule, the timeout, the next volatility point or liquidation ends a losing trade.`,
    timeout: "Hours from now until the position is closed at market regardless of price. It starts as the right edge of your drawing. Blank: no timeout.",
    tp: `${CLOSES} Blank: no fixed take profit.`,
    vPoint: `${VPOINT} Remembered for the next entry.`,
  },
} as const;

/**
 * The Plan section shared by the entry form and the edit form of an open
 * position: take profit, TP retrace line, stop loss, timeout, the
 * next-volatility-point exit and the "close on a coin" rows, each explained
 * behind its "?".
 */
export default function ManualPlanFields({
  form,
  mode,
  trackedCoins,
  movePct,
  onChange,
}: {
  /** Coins the engine tracks, for the "Close on a coin" rows. */
  trackedCoins: string[];
  /** Engine's vPoint move threshold. */
  movePct: number;
  form: ManualPlanForm;
  /** `entry` opens a position (retrace line as a percent); `edit` changes an open one (as a price). */
  mode: keyof typeof TEXT;
  onChange: (patch: Partial<ManualPlanForm>) => void;
}) {
  const text = TEXT[mode];
  const field = (key: "tp" | "sl" | "retrace" | "timeoutHours") => ({
    fullWidth: true,
    onChange: (event: { target: { value: string } }) => onChange({ [key]: event.target.value }),
    size: "small" as const,
    slotProps: NUMBER_PROPS,
    value: form[key],
  });

  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      <AlertTitle info={text.plan} variant="overline">
        Plan
      </AlertTitle>
      <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "1fr 1fr" }}>
        <SettingsInfoField {...field("tp")} info={text.tp} label="Take profit price" />
        <SettingsInfoField {...field("retrace")} info={text.retrace} label={text.retraceLabel} />
        <SettingsInfoField {...field("sl")} info={text.sl} label="Stop loss price" />
        <SettingsInfoField {...field("timeoutHours")} info={text.timeout} label="Timeout, hours" />
      </Box>
      <SettingsCheckbox
        checked={form.exitOnNextVPoint}
        info={text.vPoint}
        infoTooltipMaxWidth={420}
        label="Close on the next volatility point"
        onChange={(exitOnNextVPoint) => onChange({ exitOnNextVPoint })}
      />
      <ManualPlanCoins coins={trackedCoins} movePct={movePct} onChange={(coins) => onChange({ coins })} rows={form.coins} />
    </Box>
  );
}
