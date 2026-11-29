"use client";

import { Box, Checkbox, FormControlLabel, MenuItem, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";

import type { RuntimeDashboardState } from "@/lib/system/dashboard";
import type { PositionDirection } from "@/lib/system/trading/types";

/** The entry form's raw inputs; numbers stay text until the draft is built. */
export interface ManualPositionForm {
  account: string;
  direction: PositionDirection;
  margin: string;
  leverage: string;
  tp: string;
  sl: string;
  /** Hours from now until the position is closed regardless of price; blank = none. */
  timeoutHours: string;
  /** Close on the next volatility point the coin prints, top or bottom. */
  exitOnNextVPoint: boolean;
  notes: string;
}

const NUMBER_PROPS = { htmlInput: { inputMode: "decimal" as const } };

/** Account, side, size and plan inputs of the /live entry form. */
export default function ManualPositionFields({
  form,
  state,
  onChange,
}: {
  form: ManualPositionForm;
  state: RuntimeDashboardState;
  onChange: (patch: Partial<ManualPositionForm>) => void;
}) {
  const text = (key: Exclude<keyof ManualPositionForm, "exitOnNextVPoint">) => ({
    onChange: (event: { target: { value: string } }) => onChange({ [key]: event.target.value }),
    size: "small" as const,
    value: form[key],
  });
  const spendable = (slug: string) =>
    state.accountSummaries.find((summary) => summary.slug === slug)?.balances.spendableQuoteAsset;

  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "1fr auto" }}>
        <TextField {...text("account")} label="Account" select>
          {state.accounts.map((account) => (
            <MenuItem key={account.slug} value={account.slug}>
              {account.name}
              {spendable(account.slug) !== undefined && ` · $${spendable(account.slug)!.toFixed(2)} spendable`}
              {!account.enabled && " · new entries off"}
            </MenuItem>
          ))}
        </TextField>
        <ToggleButtonGroup
          exclusive
          onChange={(_, direction: PositionDirection | null) => direction && onChange({ direction })}
          size="small"
          value={form.direction}
        >
          <ToggleButton color="success" value="LONG">
            Long
          </ToggleButton>
          <ToggleButton color="error" value="SHORT">
            Short
          </ToggleButton>
        </ToggleButtonGroup>
      </Box>

      <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "1fr 1fr" }}>
        <TextField {...text("margin")} label="Margin, USDT" slotProps={NUMBER_PROPS} />
        <TextField {...text("leverage")} label="Leverage" slotProps={NUMBER_PROPS} />
      </Box>

      <Box>
        <Typography fontWeight={700} variant="subtitle2">
          Plan
        </Typography>
        <Typography color="text.secondary" variant="caption">
          Fixed prices and a timeout from your drawing. The engine closes the whole position at the first one reached.
          Leave one blank to skip it.
        </Typography>
      </Box>
      <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "1fr 1fr 1fr" }}>
        <TextField {...text("tp")} label="Take profit price" slotProps={NUMBER_PROPS} />
        <TextField {...text("sl")} label="Stop loss price" slotProps={NUMBER_PROPS} />
        <TextField {...text("timeoutHours")} label="Timeout, hours" slotProps={NUMBER_PROPS} />
      </Box>
      <Box>
        <FormControlLabel
          control={
            <Checkbox
              checked={form.exitOnNextVPoint}
              onChange={(_, exitOnNextVPoint) => onChange({ exitOnNextVPoint })}
              size="small"
            />
          }
          label="Close on the next volatility point, top or bottom"
        />
        <Typography color="text.secondary" component="div" sx={{ ml: 3.75 }} variant="caption">
          The position closes at market as soon as the engine detects a new volatility point on this coin, whichever
          side it is on and whatever the PnL. {form.exitOnNextVPoint && "Averaging will not run: the point that would trigger it closes the position first."}
        </Typography>
      </Box>

      <TextField {...text("notes")} label="Note (optional)" multiline placeholder="Why this trade?" />
    </Box>
  );
}
