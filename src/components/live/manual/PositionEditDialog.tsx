"use client";

import { Alert, Box, Button, Chip, CircularProgress, Typography } from "@mui/material";
import { useState } from "react";

import DialogBlur from "@/components/ui/DialogBlur";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import manualPosition from "@/lib/system/trading/manual-position";
import planExit from "@/lib/system/trading/plan-exit";
import positionRules from "@/lib/system/trading/position-rules";
import type { RuntimeHistoryPosition } from "@/lib/system/trading/types";
import manualTrade from "@/lib/system/utils/ui/manual-trade";
import planCoinDrafts from "@/lib/system/utils/ui/plan-coin-drafts";

import { AlertTitle } from "../alerts/AlertHelp";
import ManualModeChip from "./ManualModeChip";
import ManualPlanFields, { type ManualPlanForm } from "./ManualPlanFields";
import { PreviewCard, PreviewSection, TradeFigures, usd } from "./ManualPreview";
import ManualRulesEditor from "./ManualRulesEditor";
import type { PositionEdit } from "./usePositionPlans";

const HOUR_MS = 3_600_000;

/** A positive number from a form field, else undefined. */
function positive(text: string): number | undefined {
  const value = Number(text);
  return text.trim() && Number.isFinite(value) && value > 0 ? value : undefined;
}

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
    <PreviewSection title="Averaging">
      {waiting.length === 0 ? (
        <Typography variant="body2">No step waits: the engine adds no margin.</Typography>
      ) : (
        waiting.map((step) => (
          <Typography key={step.level} sx={{ fontVariantNumeric: "tabular-nums" }} variant="body2">
            Level {step.level}: adds {usd(step.marginUsdt)} margin ·{" "}
            {step.status === "RESERVED" ? "reserved now" : "taken from spendable when it happens"}
          </Typography>
        ))
      )}
      {(used > 0 || change.ladderChanged) && (
        <Typography color="text.secondary" variant="caption">
          {used > 0 && `${used} averaging fill${used === 1 ? "" : "s"} already happened and stay${used === 1 ? "s" : ""}. `}
          {change.ladderChanged &&
            (delta > 0
              ? `Reserves ${usd(delta)} more from your spendable balance (${usd(spendableUsdt)} now).`
              : delta < 0
                ? `Gives ${usd(Math.abs(delta))} of reserve back to your spendable balance.`
                : "The reserve stays the same.")}
        </Typography>
      )}
      {change.ladderChanged && waiting.length > 0 && (
        <Alert severity="info" sx={{ py: 0 }}>
          If the coin is already at or past the first waiting level, the engine may add margin on its next check.
        </Alert>
      )}
    </PreviewSection>
  );
}

/**
 * The entry form cut down to what can still change on an open position:
 * its plan (take profit, TP retrace line, stop loss, timeout, the
 * next-volatility-point exit) and its rules (averaging and the exit rules),
 * beside what the position runs under after saving. Only what changed is
 * sent, through the engine.
 */
export default function PositionEditDialog({
  position,
  accountName,
  accountTrading,
  spendableUsdt,
  movePct,
  decimals,
  mark,
  trackedCoins,
  isLive,
  busy,
  error,
  onSave,
  onClose,
}: {
  /** Coins the engine tracks, for the "Close on a coin" rows. */
  trackedCoins: string[];
  position: RuntimeHistoryPosition;
  accountName: string;
  /** The account's Trading settings: what a position without its own config runs under. */
  accountTrading: RuntimeAccountTradingConfig;
  /** The account's spendable balance, USDT. */
  spendableUsdt: number;
  /** Engine's vPoint move threshold — the default adverse-drift reference. */
  movePct: number;
  decimals: number;
  /** Latest chart price; plan levels are checked against it before saving. */
  mark: number | undefined;
  isLive: boolean;
  busy: boolean;
  error: string | null;
  onSave: (edit: PositionEdit) => void;
  onClose: () => void;
}) {
  const own = Boolean(position.trading);
  const saved = position.strategy.plan;
  const [openedAt] = useState(() => Date.now());
  const [first] = useState<ManualPlanForm>(() => ({
    coins: planCoinDrafts.fromRules(saved?.coins),
    exitOnNextVPoint: saved?.vp !== undefined,
    retrace: saved?.tpRetracePrice?.toFixed(decimals) ?? "",
    sl: saved?.sl?.toFixed(decimals) ?? "",
    timeoutHours: saved?.exp !== undefined && saved.exp > openedAt ? ((saved.exp - openedAt) / HOUR_MS).toFixed(1) : "",
    tp: saved?.tp?.toFixed(decimals) ?? "",
  }));
  const [form, setForm] = useState(first);
  const [firstTrading] = useState<RuntimeAccountTradingConfig>(() => structuredClone(position.trading ?? accountTrading));
  const [trading, setTrading] = useState(firstTrading);

  // A field left as it was keeps the saved value exactly: the form shows it
  // rounded, and an unmoved retrace line must stay armed.
  const kept = (key: "tp" | "sl" | "retrace", original: number | undefined) =>
    form[key] === first[key] ? original : positive(form[key]);
  const hours = positive(form.timeoutHours);
  const coinRules = planCoinDrafts.toRules(form.coins);
  const plan = {
    coins: coinRules,
    exp: form.timeoutHours === first.timeoutHours ? saved?.exp : hours && openedAt + hours * HOUR_MS,
    sl: kept("sl", saved?.sl),
    tp: kept("tp", saved?.tp),
    tpRetracePrice: kept("retrace", saved?.tpRetracePrice),
  };
  const planChanged =
    !planCoinDrafts.same(coinRules, saved?.coins) ||
    plan.exp !== saved?.exp || plan.sl !== saved?.sl || plan.tp !== saved?.tp || plan.tpRetracePrice !== saved?.tpRetracePrice;
  const rulesChanged =
    form.exitOnNextVPoint !== first.exitOnNextVPoint || JSON.stringify(trading) !== JSON.stringify(firstTrading);

  const change = positionRules.change({
    accountTrading,
    exitOnNextVPoint: form.exitOnNextVPoint,
    position,
    spendableUsdt,
    trading,
  });
  const invalidPlan =
    planChanged && mark !== undefined
      ? planExit.invalidReason({ direction: position.direction, now: openedAt, plan, price: mark })
      : undefined;
  const refused = invalidPlan ?? ("error" in change ? change.error : undefined);
  // The rows say what is missing themselves.
  const coinsIncomplete = form.coins.some(planCoinDrafts.incomplete);

  const { averageEntryPrice, leverage, marginUsdt, notionalUsdt } = position.exposure;
  const entry = averageEntryPrice || position.opened.price;
  const entryFeeUsdt = position.fees?.entryUsdt ?? 0;
  const estimate = manualTrade.estimate({
    direction: position.direction,
    entry,
    feeRate: entryFeeUsdt > 0 && notionalUsdt > 0 ? entryFeeUsdt / notionalUsdt : undefined,
    leverage,
    marginUsdt,
    sl: plan.sl,
    tp: plan.tp,
    tpRetracePrice: plan.tpRetracePrice,
    trading,
  });
  const exitRules = manualPosition.config.activeExitRules(trading);
  const noStop = plan.sl === undefined && !(Number(trading.stopLossUSDT ?? 50) > 0) && !(Number(trading.stopLossPercent) > 0);
  const net = position.pnl.netUsdt ?? 0;

  const save = () =>
    onSave({
      ...(planChanged ? { plan } : {}),
      ...(rulesChanged ? { rules: { exitOnNextVPoint: form.exitOnNextVPoint, trading } } : {}),
    });

  return (
    <DialogBlur maxWidth="lg" onClose={onClose} open title={`Edit ${position.symbol} ${position.direction} position`}>
      <Box sx={{ display: "grid", gap: 2, p: 2 }}>
        <Box sx={{ alignItems: "start", display: "grid", gap: 3, gridTemplateColumns: { md: "minmax(0, 1fr) minmax(0, 1fr)", xs: "1fr" } }}>
          <Box sx={{ display: "grid", gap: 2.5 }}>
            <Box sx={{ display: "grid", gap: 0.5 }}>
              <Box sx={{ alignItems: "center", display: "flex", justifyContent: "space-between" }}>
                <AlertTitle
                  info="The account, side, size and entry price are fixed once a position is open. Only its plan and its rules can change."
                  variant="overline"
                >
                  Position
                </AlertTitle>
                <ManualModeChip
                  info={
                    isLive
                      ? "Live: saving sends no order, but the plan and the rules decide when the engine closes or adds to a real position."
                      : "Sandbox: a simulated position. No order is sent and no money moves."
                  }
                  isLive={isLive}
                />
              </Box>
              <Typography sx={{ fontVariantNumeric: "tabular-nums" }} variant="body2">
                {accountName} · {usd(marginUsdt)} × {leverage} · entry {entry.toFixed(decimals)} ·{" "}
                <Box component="span" sx={{ color: net > 0 ? "success.main" : net < 0 ? "error.main" : undefined }}>
                  {usd(net, true)}
                </Box>
              </Typography>
            </Box>
            <ManualPlanFields
              form={form}
              mode="edit"
              movePct={movePct}
              onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
              trackedCoins={trackedCoins}
            />
            <ManualRulesEditor
              info={
                own
                  ? "Averaging and the exit rules of this position only. The account's Trading settings are not changed."
                  : "This position follows the account's Trading settings. Changing a rule here gives it its own copy: from then on, changes to the account's settings no longer affect it."
              }
              movePct={movePct}
              onChange={setTrading}
              trading={trading}
            />
          </Box>

          <PreviewCard
            info="What the position runs under once you save. Saved through the engine, between two of its checks; the engine checks the balance again when it saves. No order is sent."
            title="After saving"
          >
            {estimate && (
              <TradeFigures
                decimals={decimals}
                estimate={estimate}
                retraceHint="The result of closing at the TP retrace line. It only closes after the price has been past it."
                title="This position"
              />
            )}
            <PreviewSection title="Exit rules">
              {exitRules.length === 0 ? (
                <Typography variant="body2">None: only the plan, or you, closes this position.</Typography>
              ) : (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
                  {exitRules.map((name) => (
                    <Chip key={name} label={name} size="small" variant="outlined" />
                  ))}
                </Box>
              )}
            </PreviewSection>
            {(coinRules.length > 0 || form.exitOnNextVPoint) && (
              <PreviewSection title="Volatility point exits">
                {form.exitOnNextVPoint && (
                  <Typography variant="body2">
                    {position.symbol} prints its next volatility point
                  </Typography>
                )}
                {coinRules.map((rule) => (
                  <Typography key={planExit.coins.key(rule)} variant="body2">
                    {planExit.coins.describe(rule)}
                  </Typography>
                ))}
              </PreviewSection>
            )}
            {!("error" in change) && <AveragingPreview change={change} spendableUsdt={spendableUsdt} />}
            {!own && rulesChanged && (
              <Alert severity="warning">
                Saving gives this position its own copy of the rules; it stops following the account&apos;s Trading settings.
              </Alert>
            )}
            {noStop && (
              <Alert severity="warning">
                No stop loss: nothing closes a losing trade except a timeout, a volatility point exit or liquidation.
              </Alert>
            )}
            {(refused ?? error) && <Alert severity="error">{refused ?? error}</Alert>}
          </PreviewCard>
        </Box>
        <Box sx={{ alignItems: "center", display: "flex", gap: 1, justifyContent: "flex-end" }}>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || Boolean(refused) || coinsIncomplete || (!planChanged && !rulesChanged)}
            onClick={save}
            startIcon={busy ? <CircularProgress size={16} /> : undefined}
            variant="contained"
          >
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </Box>
      </Box>
    </DialogBlur>
  );
}
