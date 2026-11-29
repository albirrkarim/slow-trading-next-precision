"use client";

import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from "@mui/material";
import { useState } from "react";

import SettingsCheckbox from "@/components/settings/Components/SettingsCheckbox";
import SettingsGroup from "@/components/settings/Components/SettingsGroup";
import ExitStrategyReference from "@/components/settings/Trading/ExitStrategyReference";
import { AveragingSection } from "@/components/settings/Trading/TradingAccountSettings/AveragingSection";
import DialogBlur from "@/components/ui/DialogBlur";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import manualPosition from "@/lib/system/trading/manual-position";
import positionRules from "@/lib/system/trading/position-rules";
import type { RuntimeHistoryPosition } from "@/lib/system/trading/types";

/** What saving would do to the averaging ladder and the reserve, in words and numbers. */
function AveragingPreview({
  change,
  spendableUsdt,
}: {
  change: Exclude<ReturnType<typeof positionRules.change>, { error: string }>;
  spendableUsdt: number;
}) {
  const waiting = change.averaging.steps.filter((step) => step.status === "RESERVED" || step.status === "UNRESERVED");
  const used = change.averaging.steps.filter((step) => step.status === "USED").length;
  const delta = change.reserveDeltaUsdt;
  return (
    <Box sx={{ display: "grid", gap: 0.75 }}>
      <Typography fontWeight={700} variant="subtitle2">
        Averaging after saving
      </Typography>
      {waiting.length === 0 ? (
        <Typography variant="body2">No averaging step waits. The engine adds no margin to this position.</Typography>
      ) : (
        <Box sx={{ display: "grid", gap: 0.25 }}>
          {waiting.map((step) => (
            <Typography key={step.level} sx={{ fontVariantNumeric: "tabular-nums" }} variant="body2">
              Level {step.level}: adds ${step.marginUsdt.toFixed(2)} margin ·{" "}
              {step.status === "RESERVED" ? "reserved now" : "not reserved, taken from spendable when it happens"}
            </Typography>
          ))}
        </Box>
      )}
      <Typography color="text.secondary" variant="caption">
        {used > 0 && `${used} averaging fill${used === 1 ? "" : "s"} already happened and stay${used === 1 ? "s" : ""}. `}
        {!change.ladderChanged
          ? "The averaging settings are unchanged, so the waiting steps stay as they are."
          : delta > 0
            ? `Reserves $${delta.toFixed(2)} more from your spendable balance ($${spendableUsdt.toFixed(2)} now).`
            : delta < 0
              ? `Gives $${Math.abs(delta).toFixed(2)} of reserve back to your spendable balance.`
              : "The reserve stays the same."}
      </Typography>
      {change.ladderChanged && waiting.length > 0 && (
        <Alert severity="info" sx={{ py: 0 }}>
          If the coin is already at or past the first waiting level, the engine may add margin on its next check.
        </Alert>
      )}
    </Box>
  );
}

/**
 * Full rules editor for one open position: averaging, the exit rules and
 * the "close on the next volatility point" exit — the same editors as the
 * entry form, saved onto the position through the engine.
 */
export default function PositionRulesDialog({
  position,
  accountName,
  accountTrading,
  spendableUsdt,
  movePct,
  isLive,
  busy,
  error,
  onSave,
  onClose,
}: {
  position: RuntimeHistoryPosition;
  accountName: string;
  /** The account's Trading settings: what a position without its own config runs under. */
  accountTrading: RuntimeAccountTradingConfig;
  /** The account's spendable balance, USDT. */
  spendableUsdt: number;
  /** Engine's vPoint move threshold — the default adverse-drift reference. */
  movePct: number;
  isLive: boolean;
  busy: boolean;
  error: string | null;
  onSave: (trading: RuntimeAccountTradingConfig, exitOnNextVPoint: boolean) => void;
  onClose: () => void;
}) {
  const own = Boolean(position.trading);
  const [trading, setTrading] = useState<RuntimeAccountTradingConfig>(() =>
    structuredClone(position.trading ?? accountTrading),
  );
  const [exitOnNextVPoint, setExitOnNextVPoint] = useState(position.strategy.plan?.vp !== undefined);

  const change = positionRules.change({ accountTrading, exitOnNextVPoint, position, spendableUsdt, trading });
  const refused = "error" in change ? change.error : undefined;
  const exitRules = manualPosition.config.activeExitRules(trading);
  const plan = position.strategy.plan;
  const noStop =
    plan?.sl === undefined && !(Number(trading.stopLossUSDT ?? 50) > 0) && !(Number(trading.stopLossPercent) > 0);

  return (
    <DialogBlur maxWidth="lg" onClose={onClose} open title={`Edit rules: ${position.symbol} ${position.direction} · ${accountName}`}>
      <Box sx={{ display: "grid", gap: 2, p: 2 }}>
        <Alert severity={own ? "info" : "warning"}>
          {own
            ? "These rules are saved on this position only. The account's Trading settings are not changed."
            : "This position follows the account's Trading settings. Saving gives it its own copy of the rules: from then on, changes to the account's settings no longer affect it."}
          {isLive && " LIVE: no order is sent by saving, but the rules decide when the engine closes or adds to a real position."}
        </Alert>
        <Box sx={{ alignItems: "start", display: "grid", gap: 3, gridTemplateColumns: { md: "minmax(0, 3fr) minmax(0, 2fr)", xs: "1fr" } }}>
          <Stack gap={3}>
            <SettingsCheckbox
              checked={exitOnNextVPoint}
              info="Closes the position when the coin prints its next volatility point, top or bottom, whatever the PnL. Switching it on here counts from the latest point that exists now."
              label="Close on the next volatility point, top or bottom"
              labelFontWeight={700}
              onChange={setExitOnNextVPoint}
            />
            <AveragingSection setTradingConfig={setTrading} tradingConfig={trading} />
            <SettingsGroup title="Exit rules">
              <Stack gap={1.5}>
                <Typography color="text.secondary" variant="body2">
                  Each rule is off until you give it a value or switch it on. They work as in automatic trading, and the
                  engine reads them on its next check. The plan&apos;s TP, SL and timeout are changed with the move button
                  on the drawing.
                </Typography>
                <ExitStrategyReference defaultAdverseDriftPct={movePct} setTradingConfig={setTrading} tradingConfig={trading} />
              </Stack>
            </SettingsGroup>
          </Stack>

          <Box sx={{ display: "grid", gap: 2, position: { md: "sticky" }, top: 0 }}>
            <Box sx={{ display: "grid", gap: 0.75 }}>
              <Typography fontWeight={700} variant="subtitle2">
                Exit rules after saving
              </Typography>
              {exitRules.length === 0 ? (
                <Typography variant="body2">None. Only the plan, or you, closes this position.</Typography>
              ) : (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
                  {exitRules.map((name) => (
                    <Chip key={name} label={name} size="small" variant="outlined" />
                  ))}
                </Box>
              )}
              <Typography color="text.secondary" variant="caption">
                Next volatility point: {exitOnNextVPoint ? "closes the position" : "does not close it"}.
              </Typography>
            </Box>
            {!("error" in change) && <AveragingPreview change={change} spendableUsdt={spendableUsdt} />}
            {noStop && (
              <Alert severity="warning">
                No stop loss: the plan has no stop loss price and no stop loss rule is on, so nothing closes this trade on
                a loss except a timeout, a volatility point exit or liquidation.
              </Alert>
            )}
            {(refused ?? error) && <Alert severity="error">{refused ?? error}</Alert>}
          </Box>
        </Box>
        <Box sx={{ alignItems: "center", display: "flex", gap: 1, justifyContent: "flex-end" }}>
          <Typography color="text.secondary" sx={{ flex: 1 }} variant="caption">
            Saved through the engine, between two of its checks. The engine checks the balance again when it saves.
          </Typography>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || Boolean(refused)}
            onClick={() => onSave(trading, exitOnNextVPoint)}
            startIcon={busy ? <CircularProgress size={16} /> : undefined}
            variant="contained"
          >
            {busy ? "Saving…" : "Save rules"}
          </Button>
        </Box>
      </Box>
    </DialogBlur>
  );
}
