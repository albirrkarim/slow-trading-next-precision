"use client";

import {
  Box,
  Grid,
  MenuItem,
  Switch,
  Typography,
} from "@mui/material";
import type { UnifiedFuturesPositionMode } from "@/lib/exchange/types";
import type { RuntimeAccountConfig } from "@/lib/system/runtime";
import leverageLimit from "@/lib/system/trading/leverage-limit";
import SettingsInfoField from "../../Components/SettingsInfoField";

import { CredentialSettingsField } from "./CredentialSettingsField";
import {
  FUTURES_POSITION_MODE_OPTIONS,
  getExchangeAccountTypeLabel,
  isInAccounting,
} from "./utils";

/** A titled on/off setting with a one-line explanation; the whole card toggles it. */
function StatusSwitchCard({
  checked,
  description,
  onChange,
  title,
}: {
  checked: boolean;
  description: string;
  onChange: (checked: boolean) => void;
  title: string;
}) {
  return (
    <Box
      component="label"
      sx={(theme) => ({
        alignItems: "flex-start",
        border: `1px solid ${checked ? theme.palette.success.main : theme.palette.divider}`,
        borderRadius: 1.5,
        cursor: "pointer",
        display: "flex",
        gap: 1,
        height: "100%",
        px: 1.5,
        py: 1,
        transition: "border-color 120ms",
      })}
    >
      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
        <Typography fontWeight={700} variant="body2">
          {title}
          <Typography
            color={checked ? "success.main" : "text.secondary"}
            component="span"
            sx={{ fontWeight: 600, ml: 1 }}
            variant="caption"
          >
            {checked ? "On" : "Off"}
          </Typography>
        </Typography>
        <Typography color="text.secondary" display="block" variant="caption">
          {description}
        </Typography>
      </Box>
      <Switch
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        size="small"
        sx={{ mt: 0.25 }}
      />
    </Box>
  );
}

export interface RevealedCredentials {
  accountId: string;
  apiKey: boolean;
  apiSecret: boolean;
  passphrase: boolean;
}

export function AccountEditForm({
  account,
  hideCredentials,
  pairModeMissingHedge,
  revealedCredentials,
  setCredentialRevealed,
  updateExchangeAccount,
}: {
  account: RuntimeAccountConfig;
  hideCredentials?: boolean;
  pairModeMissingHedge: boolean;
  revealedCredentials: RevealedCredentials;
  setCredentialRevealed: (
    key: "apiKey" | "apiSecret" | "passphrase",
    revealed: boolean,
  ) => void;
  updateExchangeAccount: (
    accountId: string,
    updater: (account: RuntimeAccountConfig) => RuntimeAccountConfig,
  ) => void;
}) {
  return (
    <Grid container spacing={1.25}>
      <Grid size={{ xs: 12, md: 4 }}>
        <SettingsInfoField
          label="Account Name"
          size="small"
          fullWidth
          value={account.name}
          onChange={(event) =>
            updateExchangeAccount(
              account.slug,
              (current) => ({
                ...current,
                name: event.target.value,
                updatedAt: Date.now(),
              }),
            )
          }
          info="Label shown in the dashboard so you can recognize the exchange account."
        />
      </Grid>

      <Grid size={{ xs: 12, md: 4 }}>
        <SettingsInfoField
          label="Account Type"
          size="small"
          fullWidth
          value="Binance"
          slotProps={{ input: { readOnly: true } }}
          info="All PRECISION accounts use the shared Binance exchange adapter."
        />
      </Grid>

      <Grid size={{ xs: 12, md: 4 }}>
        <SettingsInfoField
          label="Futures Position Mode"
          select
          size="small"
          fullWidth
          value={
            account.futuresPositionMode ??
            "ONE_WAY"
          }
          onChange={(event) =>
            updateExchangeAccount(
              account.slug,
              (current) => ({
                ...current,
                futuresPositionMode: event.target
                  .value as UnifiedFuturesPositionMode,
                updatedAt: Date.now(),
              }),
            )
          }
          error={pairModeMissingHedge}
          helperText={
            pairModeMissingHedge
              ? "Pair strategy needs Hedge mode — the runtime refuses to start while this account is enabled."
              : undefined
          }
          info="Binance futures position mode of this exchange account. Pair strategies (both / streak with entryLegs BOTH) require Hedge. PRECISION never changes it on the exchange — switch it in Binance first, then match it here; live trading verifies it against Binance before every pair entry."
        >
          {FUTURES_POSITION_MODE_OPTIONS.map((option) => (
            <MenuItem key={option.value} value={option.value}>
              {option.label}
            </MenuItem>
          ))}
        </SettingsInfoField>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <SettingsInfoField
          label="Main or Sub-account"
          select
          size="small"
          fullWidth
          value={account.subAccount ? "sub" : "main"}
          onChange={(event) =>
            updateExchangeAccount(account.slug, ({ subAccount: _subAccount, ...current }) => ({
              ...current,
              ...(event.target.value === "sub" ? { subAccount: true } : {}),
              updatedAt: Date.now(),
            }))
          }
          info="Whether this API key belongs to a Binance main account or a sub-account. Since 12 August 2025 Binance does not allow leverage above 5× on a regular user's sub-account: a higher order fails with error −4421. Marking it here caps the leverage hint of the /live entry form at 5×. PRECISION cannot read this from Binance; set it to match the account."
        >
          <MenuItem value="main">Main account</MenuItem>
          <MenuItem value="sub">Sub-account (max 5×)</MenuItem>
        </SettingsInfoField>
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <SettingsInfoField
          label="Leverage Cap (×)"
          type="number"
          size="small"
          fullWidth
          placeholder={account.subAccount ? String(leverageLimit.account.subAccountMax) : "the coin's own limit"}
          value={account.leverageCap ?? ""}
          onChange={(event) =>
            updateExchangeAccount(account.slug, ({ leverageCap: _leverageCap, ...current }) => {
              const leverageCap = leverageLimit.account.normalizeCap(event.target.value);
              return { ...current, ...(leverageCap ? { leverageCap } : {}), updatedAt: Date.now() };
            })
          }
          slotProps={{ htmlInput: { max: 125, min: 1, step: 1 }, inputLabel: { shrink: true } }}
          info="Optional. Binance's own leverage ceiling on this account when it differs from the usual: for example 20 for a futures account younger than 30 days (Binance's new-account rule), or a higher number for a sub-account Binance has exempted from the 5× rule. Empty: 5× for a sub-account, and only the coin's own limit for a main account. It only sets the leverage hint of the /live entry form; it is not the leverage your strategy trades with."
        />
      </Grid>

      <Grid size={{ xs: 12, sm: 6 }}>
        <StatusSwitchCard
          checked={account.enabled}
          description="Open new positions. Open positions are still managed when off."
          onChange={(checked) =>
            updateExchangeAccount(account.slug, (current) => ({
              ...current,
              enabled: checked,
              updatedAt: Date.now(),
            }))
          }
          title="New entries"
        />
      </Grid>

      <Grid size={{ xs: 12, sm: 6 }}>
        <StatusSwitchCard
          checked={isInAccounting(account)}
          description="Count balance, trades and P&L in treasury and finance. Trading is unaffected."
          onChange={(checked) =>
            updateExchangeAccount(account.slug, (current) => ({
              ...current,
              accountingEnabled: checked,
              updatedAt: Date.now(),
            }))
          }
          title="Accounting"
        />
      </Grid>

      <Grid size={{ xs: 12 }}>
        <SettingsInfoField
          label="Description"
          size="small"
          fullWidth
          multiline
          minRows={2}
          maxRows={4}
          value={account.description}
          onChange={(event) =>
            updateExchangeAccount(
              account.slug,
              (current) => ({
                ...current,
                description: event.target.value,
                updatedAt: Date.now(),
              }),
            )
          }
          info="Optional notes about what this exchange account is for."
        />
      </Grid>

      {!hideCredentials && (
      <Grid size={{ xs: 12 }}>
        <CredentialSettingsField
          label={`${getExchangeAccountTypeLabel(
            account.type,
          )} API Key`}
          value={account.credentials.apiKey}
          revealed={revealedCredentials.apiKey}
          setRevealed={(revealed) =>
            setCredentialRevealed("apiKey", revealed)
          }
          onChange={(value) =>
            updateExchangeAccount(
              account.slug,
              (current) => ({
                ...current,
                credentials: {
                  ...current.credentials,
                  apiKey: value,
                },
                updatedAt: Date.now(),
              }),
            )
          }
          info="Private API key used for this account's balance checks and live orders."
        />
      </Grid>
      )}

      {!hideCredentials && (
      <Grid size={{ xs: 12 }}>
        <CredentialSettingsField
          label={`${getExchangeAccountTypeLabel(
            account.type,
          )} API Secret`}
          value={account.credentials.apiSecret}
          revealed={revealedCredentials.apiSecret}
          setRevealed={(revealed) =>
            setCredentialRevealed("apiSecret", revealed)
          }
          onChange={(value) =>
            updateExchangeAccount(
              account.slug,
              (current) => ({
                ...current,
                credentials: {
                  ...current.credentials,
                  apiSecret: value,
                },
                updatedAt: Date.now(),
              }),
            )
          }
          info="Private API secret saved into the local PRECISION config JSON."
        />
      </Grid>
      )}

      {hideCredentials && (
        <Grid size={{ xs: 12 }}>
          <Typography color="text.secondary" variant="caption">
            Exchange credentials are managed on the live dashboard
            — backtest configs never store API keys.
          </Typography>
        </Grid>
      )}

    </Grid>
  );
}
