"use client";

import { Box, Button, MenuItem, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";

import SettingsInfoField from "@/components/settings/Components/SettingsInfoField";
import type { RuntimeDashboardState } from "@/lib/system/dashboard";
import leverageLimit, { type LeverageTier } from "@/lib/system/trading/leverage-limit";
import type { PositionDirection } from "@/lib/system/trading/types";
import planCoinDrafts from "@/lib/system/utils/ui/plan-coin-drafts";

import { AlertHelp, AlertTitle } from "../alerts/AlertHelp";
import ManualPlanFields, { type ManualPlanForm } from "./ManualPlanFields";

/**
 * The entry form's raw inputs; numbers stay text until the draft is built.
 * Its plan's `retrace` is a percent of price from the fill price.
 */
export interface ManualPositionForm extends ManualPlanForm {
  account: string;
  direction: PositionDirection;
  margin: string;
  leverage: string;
  notes: string;
}

const NUMBER_PROPS = { htmlInput: { inputMode: "decimal" as const } };

/** "$50" / "$1.2K" / "$3M" */
function compactUsd(value: number): string {
  if (value >= 1e6) return `$${+(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `$${+(value / 1e3).toFixed(1)}K`;
  return `$${+value.toFixed(2)}`;
}

function LeverageHint({
  tiers,
  error,
  symbol,
  margin,
  leverage,
  onUseMax,
}: {
  tiers: LeverageTier[];
  /** Why the limit could not be read. */
  error?: string;
  symbol: string;
  margin: number;
  leverage: number;
  onUseMax: (max: number) => void;
}) {
  const row = { alignItems: "center", display: "flex", gap: 0.25, gridColumn: "1 / -1", mt: -1 } as const;
  if (error) {
    return (
      <Box sx={row}>
        <Typography color="warning.main" variant="caption">
          Binance leverage limit unavailable
        </Typography>
        <AlertHelp info={error} />
      </Box>
    );
  }
  const max = leverageLimit.maxFor(tiers, margin);
  if (max === undefined) return null;
  const over = leverage > max;
  const tier = leverageLimit.tierOf(tiers, margin * max);
  return (
    <Box sx={row}>
      <Typography color={over ? "warning.main" : "text.secondary"} variant="caption">
        {over ? `Above Binance's ${max}×: a live order would be rejected` : `Binance: up to ${max}× at this margin`}
      </Typography>
      <AlertHelp
        info={`${symbol} on Binance allows up to ${max}× at $${+margin.toFixed(2)} margin${
          tier ? ` (positions under ${compactUsd(tier.to)})` : ""
        }. Nothing is blocked here: sandbox accepts any leverage, and a live order above the limit is rejected by the exchange.`}
      />
      <Box sx={{ flex: 1 }} />
      {leverage !== max && (
        <Button onClick={() => onUseMax(max)} size="small" sx={{ minWidth: 0, px: 1, py: 0, textTransform: "none" }}>
          Use {max}×
        </Button>
      )}
    </Box>
  );
}

/** Account, side, size and plan inputs of the /live entry form. */
export default function ManualPositionFields({
  form,
  state,
  onChange,
  symbol,
  leverage,
  movePct,
}: {
  /** Engine's vPoint move threshold. */
  movePct: number;
  form: ManualPositionForm;
  state: RuntimeDashboardState;
  onChange: (patch: Partial<ManualPositionForm>) => void;
  symbol: string;
  /** The coin's Binance leverage tiers (empty when unknown), or why they could not be read. */
  leverage: { tiers: LeverageTier[]; error?: string };
}) {
  const text = (key: "account" | "leverage" | "margin" | "notes") => ({
    fullWidth: true,
    onChange: (event: { target: { value: string } }) => onChange({ [key]: event.target.value }),
    size: "small" as const,
    value: form[key],
  });
  const spendable = (slug: string) =>
    state.accountSummaries.find((summary) => summary.slug === slug)?.balances.spendableQuoteAsset;

  return (
    <Box sx={{ display: "grid", gap: 2.5 }}>
      <Box sx={{ display: "grid", gap: 1.5 }}>
        <AlertTitle variant="overline">Account and size</AlertTitle>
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
          <SettingsInfoField
            {...text("margin")}
            info="Your own money put into this position, in USDT. Position size = margin × leverage. The engine can commit less when the balance or the averaging reserve does not fit. Remembered per account for the next entry."
            label="Margin, USDT"
            slotProps={NUMBER_PROPS}
          />
          <SettingsInfoField
            {...text("leverage")}
            info="Multiplier on the margin. Higher leverage brings the liquidation price closer. Remembered per account for the next entry."
            label="Leverage"
            slotProps={NUMBER_PROPS}
          />
          <LeverageHint
            error={leverage.error}
            leverage={Number(form.leverage)}
            margin={Number(form.margin)}
            onUseMax={(max) => onChange({ leverage: String(max) })}
            symbol={symbol}
            tiers={leverage.tiers}
          />
        </Box>
      </Box>

      <ManualPlanFields form={form} mode="entry" movePct={movePct} onChange={onChange} trackedCoins={planCoinDrafts.tracked(state)} />

      <TextField {...text("notes")} label="Note (optional)" multiline placeholder="Why this trade?" />
    </Box>
  );
}
