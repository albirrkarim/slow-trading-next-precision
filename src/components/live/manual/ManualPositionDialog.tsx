"use client";

import { Alert, Box, Button, CircularProgress } from "@mui/material";
import { useMemo, useState } from "react";

import layoutStore from "@/components/charts/layout-store";
import TradingLivePreview from "@/components/dashboard/entry/TradingLivePreview";
import { selectAccountPreviewState } from "@/components/settings/Trading/TradingSettingsPreview";
import DialogBlur from "@/components/ui/DialogBlur";
import type { RuntimeManualOpenOutcome } from "@/lib/precision/monitoring/manual";
import type { RuntimeDashboardState } from "@/lib/system/dashboard";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import manualPosition from "@/lib/system/trading/manual-position";
import pendingEntry from "@/lib/system/trading/pending-entry";
import manualTrade from "@/lib/system/utils/ui/manual-trade";
import planCoinDrafts from "@/lib/system/utils/ui/plan-coin-drafts";
import type { TradePlan } from "@/lib/system/utils/ui/trade-plan";

import ManualPositionFields, { type ManualPositionForm } from "./ManualPositionFields";
import ManualRulesEditor from "./ManualRulesEditor";
import ManualTradeSummary from "./ManualTradeSummary";
import ManualTriggerFields, { type ManualEntryWhen, type ManualTriggerForm } from "./ManualTriggerFields";
import { useLeverageLimit } from "./useLeverageLimit";
import { openManualPosition, useManualDryRun, type ManualPositionDraft } from "./useManualPosition";
import type { PendingEntryDraft } from "./usePendingEntries";

const HOUR_MS = 3_600_000;

/** A positive number from a form field, else undefined. */
function positive(text: string): number | undefined {
  const value = Number(text);
  return text.trim() && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** Form defaults for one account: its usual margin and leverage. */
function sizeDefaults(trading: RuntimeAccountTradingConfig): Pick<ManualPositionForm, "leverage" | "margin"> {
  return {
    leverage: String(trading.exactLeverage || trading.maxLeverage || 1),
    margin: String(trading.maxEntryMargin && trading.maxEntryMargin > 0 ? trading.maxEntryMargin : 10),
  };
}

/**
 * PROD:MANUAL_ENTRY_PREFERENCES — the margin and leverage last used with this
 * account, else its usual ones from its Trading settings.
 */
function sizeFor(account: { slug: string; trading: RuntimeAccountTradingConfig } | undefined): Pick<ManualPositionForm, "leverage" | "margin"> {
  const last = account && layoutStore.snapshot().entry?.s?.[account.slug];
  if (last) return { leverage: String(last.l), margin: String(last.m) };
  return sizeDefaults(account?.trading ?? ({} as RuntimeAccountTradingConfig));
}

/** A number ≥ 0 from a form field, else undefined. */
function nonNegative(text: string): number | undefined {
  const value = Number(text);
  return text.trim() && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * `/live` entry form: account, size, the drawn plan, and the rules this
 * position will run under, beside the money view and the engine's own
 * answer. It either opens the position now or arms it as a pending entry at
 * the drawn price. Both happen in the engine's mode — simulated in sandbox,
 * a real exchange order in live, which asks for a second click.
 */
export default function ManualPositionDialog({
  state,
  symbol,
  plan,
  mark,
  decimals,
  movePct,
  onClose,
  onOpened,
  onArm,
  onArmed,
}: {
  state: RuntimeDashboardState;
  symbol: string;
  /** The drawing the form starts from. */
  plan: TradePlan;
  /** Latest chart price, the expected fill. */
  mark: number;
  decimals: number;
  movePct: number;
  onClose: () => void;
  onOpened: (outcome: RuntimeManualOpenOutcome) => void;
  /** Saves a pending entry on the server; resolves to an error message or null. */
  onArm: (draft: PendingEntryDraft) => Promise<string | null>;
  onArmed: () => void;
}) {
  const isLive = state.activeMode === "live";
  // PROD:MANUAL_ENTRY_PREFERENCES — the form starts from the last entry's
  // account, size and next-volatility-point choice, saved on the server.
  const [remembered] = useState(() => layoutStore.snapshot().entry);
  const firstAccount = state.accounts.find((item) => item.slug === remembered?.a) ?? state.accounts[0];
  const [openedAt] = useState(() => Date.now());
  const [form, setForm] = useState<ManualPositionForm>(() => ({
    account: firstAccount?.slug ?? "",
    coins: [],
    direction: plan.side,
    exitOnNextVPoint: remembered?.vp === 1,
    notes: "",
    sl: plan.sl.toFixed(decimals),
    timeoutHours: plan.end > openedAt ? ((plan.end - openedAt) / HOUR_MS).toFixed(1) : "",
    tp: plan.tp[0].toFixed(decimals),
    retrace: remembered?.rp ? String(remembered.rp) : "",
    ...sizeFor(firstAccount),
  }));
  // BOTH:MANUAL_POSITION_PLAN_ONLY — averaging and every exit rule start off.
  const [trading, setTrading] = useState<RuntimeAccountTradingConfig>(() =>
    manualPosition.config.defaults(firstAccount?.trading ?? ({ notes: "", takeProfitPercent: 0 } as RuntimeAccountTradingConfig)),
  );
  // PROD:PENDING_ENTRY — a drawing ahead of the price starts as "arm".
  const [when, setWhen] = useState<ManualEntryWhen>(() =>
    Math.abs(plan.entry - mark) / mark > 0.002 || plan.t > openedAt ? "armed" : "now",
  );
  const [trigger, setTrigger] = useState<ManualTriggerForm>(() => ({
    adversePct: "0.5",
    entry: plan.entry.toFixed(decimals),
    favorPct: "0.5",
  }));
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const account = state.accounts.find((item) => item.slug === form.account);
  // PROD:MANUAL_LEVERAGE_LIMIT — a hint and a "use max" button; nothing is blocked.
  const leverageLimit = useLeverageLimit(symbol, form.account, state.config.tradingMode === "futures");
  const update = (patch: Partial<ManualPositionForm>) => {
    setConfirming(false);
    setFailure(null);
    // Another account brings its own rules and usual size.
    const next = patch.account && state.accounts.find((item) => item.slug === patch.account);
    if (next && patch.account !== form.account) {
      setTrading(manualPosition.config.defaults(next.trading));
      setForm((current) => ({ ...current, ...patch, ...sizeFor(next) }));
      return;
    }
    setForm((current) => ({ ...current, ...patch }));
  };

  const margin = positive(form.margin);
  const leverage = positive(form.leverage);
  const timeoutHours = positive(form.timeoutHours);
  const tpRetracePct = positive(form.retrace);
  const coinRules = useMemo(() => planCoinDrafts.toRules(form.coins), [form.coins]);
  const coinsIncomplete = form.coins.some(planCoinDrafts.incomplete);
  const draft = useMemo<ManualPositionDraft | null>(() => {
    if (!account || !margin || !leverage) return null;
    return {
      account: account.slug,
      direction: form.direction,
      exitOnNextVPoint: form.exitOnNextVPoint,
      leverage,
      marginUsdt: margin,
      notes: form.notes.trim() || undefined,
      plan: {
        exp: timeoutHours ? Math.floor(openedAt / 60_000) * 60_000 + timeoutHours * HOUR_MS : undefined,
        sl: positive(form.sl),
        tp: positive(form.tp),
        tpRetracePct,
        ...(coinRules.length > 0 ? { coins: coinRules } : {}),
      },
      symbol,
      trading,
    };
  }, [account, coinRules, form.direction, form.exitOnNextVPoint, form.notes, form.sl, form.tp, leverage, margin, openedAt, symbol, timeoutHours, tpRetracePct, trading]);
  const armed = when === "armed";
  // The engine is only asked about an entry that would open now.
  const dryRun = useManualDryRun(armed ? null : draft);

  const triggerEntry = positive(trigger.entry);
  const favorPct = nonNegative(trigger.favorPct);
  const adversePct = nonNegative(trigger.adversePct);
  const band =
    triggerEntry && favorPct !== undefined && adversePct !== undefined
      ? pendingEntry.band({ adversePct, dir: form.direction, entry: triggerEntry, favorPct })
      : undefined;
  const armDraft: PendingEntryDraft | null =
    draft && triggerEntry && favorPct !== undefined && adversePct !== undefined
      ? { ...draft, adversePct, entry: triggerEntry, favorPct, from: plan.t, to: plan.end }
      : null;

  const engine = dryRun.outcome?.estimate;
  const estimate = manualTrade.estimate({
    direction: form.direction,
    entry: armed ? (triggerEntry ?? 0) : (engine?.markPrice ?? mark),
    feeRate: engine && engine.notionalUsdt > 0 ? engine.feeUsdt / engine.notionalUsdt : undefined,
    leverage: leverage ?? 0,
    marginUsdt: margin ?? 0,
    sl: positive(form.sl),
    tp: positive(form.tp),
    tpRetracePct,
    trading,
  });
  const rulesAdded =
    trading.enableWatchLogic === true || manualPosition.config.activeExitRules(trading).length > 0;
  const noStop =
    !positive(form.sl) && !(Number(trading.stopLossUSDT) > 0) && !(Number(trading.stopLossPercent) > 0);

  /** Remembers this entry's account, size, vPoint exit and retrace-line percent for the next one. */
  const remember = () => {
    if (!draft) return;
    const previous = layoutStore.snapshot().entry;
    layoutStore.entry.set({
      a: draft.account,
      s: { ...previous?.s, [draft.account]: { l: draft.leverage, m: draft.marginUsdt } },
      ...(draft.exitOnNextVPoint ? { vp: 1 as const } : {}),
      ...(draft.plan.tpRetracePct ? { rp: draft.plan.tpRetracePct } : {}),
    });
  };

  const submit = async () => {
    if (!draft || (armed && !armDraft)) return;
    if (isLive && !confirming) {
      setConfirming(true);
      return;
    }
    setSubmitting(true);
    setFailure(null);
    if (armed) {
      const error = await onArm(armDraft!);
      setSubmitting(false);
      setConfirming(false);
      if (error) setFailure(error);
      else {
        remember();
        onArmed();
      }
      return;
    }
    // The timeout counts from the moment of the order, not from when the form opened.
    const outcome = await openManualPosition({
      ...draft,
      plan: { ...draft.plan, exp: timeoutHours ? Date.now() + timeoutHours * HOUR_MS : undefined },
    });
    setSubmitting(false);
    setConfirming(false);
    if (outcome.executed) {
      remember();
      onOpened(outcome);
    } else setFailure(outcome.blockReason ?? "The position was not opened.");
  };

  const blocked = coinsIncomplete || (armed ? !armDraft : !draft || Boolean(dryRun.outcome?.blockReason));
  const size = margin && leverage ? `$${margin} × ${leverage}` : "";
  const where = isLive ? "live" : "in sandbox";
  const label = armed
    ? submitting
      ? "Arming…"
      : confirming
        ? `Confirm: arm a real ${symbol} ${form.direction} ${size}`
        : `Arm ${symbol} ${form.direction} at ${trigger.entry} ${where}`
    : submitting
      ? "Opening…"
      : confirming
        ? `Confirm real order: ${symbol} ${form.direction} ${size}`
        : `Open ${symbol} ${form.direction} ${where}`;
  const changeMode = () => {
    setConfirming(false);
    setFailure(null);
  };

  return (
    <DialogBlur maxWidth="lg" onClose={onClose} open title={`Open a manual ${symbol} position`}>
      <Box sx={{ display: "grid", gap: 2, p: 2 }}>
        {isLive && <Alert severity="warning">LIVE — this places a real order on the exchange with the selected account.</Alert>}
        <Box sx={{ alignItems: "start", display: "grid", gap: 3, gridTemplateColumns: { md: "minmax(0, 1fr) minmax(0, 1fr)", xs: "1fr" } }}>
          <Box sx={{ display: "grid", gap: 2.5 }}>
            <ManualTriggerFields
              band={band}
              decimals={decimals}
              direction={form.direction}
              isLive={isLive}
              onChange={(patch) => {
                changeMode();
                setTrigger((current) => ({ ...current, ...patch }));
              }}
              onWhenChange={(next) => {
                changeMode();
                setWhen(next);
              }}
              trigger={trigger}
              when={when}
              window={{ from: plan.t, to: plan.end }}
            />
            <ManualPositionFields
              form={form}
              leverage={leverageLimit}
              movePct={movePct}
              onChange={update}
              state={state}
              symbol={symbol}
            />
            {account && (
              <ManualRulesEditor movePct={movePct} onChange={setTrading} trading={trading} />
            )}
          </Box>
          <Box sx={{ display: "grid", gap: 2 }}>
            <ManualTradeSummary
              armed={armed}
              checking={dryRun.checking}
              decimals={decimals}
              estimate={estimate}
              outcome={dryRun.outcome}
            >
              {noStop && (
                <Alert severity="warning">
                  No stop loss: nothing closes a losing trade
                  {timeoutHours || form.exitOnNextVPoint ? " except its timeout or the next volatility point" : " except liquidation"}.
                </Alert>
              )}
            </ManualTradeSummary>
            {account && margin && leverage && rulesAdded && (
              <TradingLivePreview
                config={{ ...state.config, ...trading, exactLeverage: leverage, maxEntryMargin: margin, maxEntryMarginPct: 0 }}
                dashboardState={selectAccountPreviewState(state, account.slug)}
              />
            )}
          </Box>
        </Box>
        {failure && <Alert severity="error">{failure}</Alert>}
        <Box sx={{ alignItems: "center", display: "flex", gap: 1, justifyContent: "flex-end" }}>
          <Button disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            color={isLive ? "error" : "primary"}
            disabled={blocked || submitting}
            onClick={() => void submit()}
            startIcon={submitting ? <CircularProgress size={16} /> : undefined}
            variant="contained"
          >
            {label}
          </Button>
        </Box>
      </Box>
    </DialogBlur>
  );
}
