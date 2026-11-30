"use client";

import axios from "axios";
import { useMemo, useState } from "react";

import { endpoints } from "@/components/endpoints";
import type { RuntimeDashboardState } from "@/lib/system/dashboard";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import planExit from "@/lib/system/trading/plan-exit";
import type { PositionPlan, RuntimeHistoryPosition } from "@/lib/system/trading/types";
import manualTrade from "@/lib/system/utils/ui/manual-trade";
import tradePlan, { type TradePlan, type TradePlanAction } from "@/lib/system/utils/ui/trade-plan";

const HOUR_MS = 3_600_000;
/** Where a newly added TP or SL starts, percent from the current price. */
const NEW_LEVEL_PCT = 1;
const NEW_TIMEOUT_MS = 4 * HOUR_MS;

/**
 * What the edit form changes on an open position. Only the part that changed
 * is given: the whole plan (a level left out is removed), the rules, or both.
 */
export interface PositionEdit {
  /** `coins` given (even empty) replaces the coin rules; left out keeps them. */
  plan?: Pick<PositionPlan, "tp" | "sl" | "exp" | "tpRetracePrice" | "coins">;
  rules?: { trading: RuntimeAccountTradingConfig; exitOnNextVPoint: boolean };
}

/** What the operator is doing to one position from its drawing. */
type Mode =
  /** Dragging the plan's TP, SL and timeout on the chart. */
  | { kind: "drag"; id: string; draft: TradePlan }
  /** Editing the plan, averaging and the exit rules in the edit form. */
  | { kind: "rules"; id: string }
  | { kind: "close"; id: string }
  | { kind: "info"; id: string };

export interface PositionPlansApi {
  /** One drawing per open position of the charted coin; the edited one is draggable. */
  plans: TradePlan[];
  /** Handles an icon click when `plan` is a position's drawing; false otherwise. */
  act: (plan: TradePlan, action: TradePlanAction) => boolean;
  /** Takes the chart's plans after a drag and keeps the edited position's draft. */
  drag: (plans: TradePlan[]) => void;
  /** The position being edited or closed, with what the panel needs. */
  active:
    | {
        mode: Mode;
        position: RuntimeHistoryPosition;
        accountName: string;
        /** Why the edited plan cannot be saved at the current price. */
        invalid?: string;
      }
    | undefined;
  busy: boolean;
  error: string | null;
  /** Changes the edit draft (remove a level). */
  change: (update: (draft: TradePlan) => TradePlan) => void;
  /**
   * Adds a missing level to the draft: TP or SL 1% from the current price, a
   * timeout 4 hours from now, a TP retrace line halfway from the entry to TP.
   */
  add: (level: "tp" | "sl" | "end" | "retrace") => void;
  save: () => Promise<void>;
  /**
   * Saves the edit form: the plan first, then the position's own Trading
   * config with its next-volatility-point exit, each only when given.
   */
  saveEdit: (edit: PositionEdit) => Promise<void>;
  close: () => Promise<void>;
  cancel: () => void;
}

function signedUsd(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}$${Math.abs(value).toFixed(2)}`;
}

function failureMessage(failure: unknown, fallback: string): string {
  const message = axios.isAxiosError(failure) ? (failure.response?.data as { error?: string } | undefined)?.error : undefined;
  return message ?? fallback;
}

/** "SHORT 69.91 · Main · $9.96 × 4 · −$0.34 (−0.84%) · ⏱ 4h 29m left" */
function describe(position: RuntimeHistoryPosition, accountName: string, decimals: number, now: number): string {
  const plan = position.strategy.plan;
  const net = position.pnl.netUsdt ?? 0;
  const pct = position.pnl.netPct ?? 0;
  return [
    `${position.direction} ${(position.exposure.averageEntryPrice || position.opened.price).toFixed(decimals)}`,
    accountName,
    `$${position.exposure.marginUsdt.toFixed(2)} × ${position.exposure.leverage}`,
    `${signedUsd(net)} (${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct).toFixed(2)}%)`,
    plan?.exp !== undefined && (plan.exp > now ? `⏱ ${tradePlan.formatSpan(plan.exp - now)} left` : "timeout due"),
    plan?.vp !== undefined && "closes on the next volatility point",
    plan?.tpRetracePrice !== undefined && `TP retrace ${plan.tpRetracePrice.toFixed(decimals)}${plan.tpRetraceArmedAt ? " armed" : ""}`,
    plan?.coins?.length && `watches ${[...new Set(plan.coins.map((rule) => rule.s))].join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * A position's drawing with its size, so the TP and SL labels can show the
 * USDT result of closing there. Levels are measured from the average entry:
 * after averaging that, not the first fill, is what the PnL follows.
 */
function drawingOf(position: RuntimeHistoryPosition, now: number): TradePlan | undefined {
  const base = tradePlan.fromPosition(position, now, { partial: true });
  if (!base) return undefined;
  const { averageEntryPrice, notionalUsdt, quantity } = position.exposure;
  const entry = averageEntryPrice > 0 ? averageEntryPrice : base.entry;
  const entryFeeUsdt = Math.max(0, position.fees?.entryUsdt ?? 0);
  return {
    ...base,
    entry,
    size: {
      entry,
      entryFeeUsdt,
      // The rate the position actually paid at entry, else the usual taker fee.
      feeRate: entryFeeUsdt > 0 && notionalUsdt > 0 ? entryFeeUsdt / notionalUsdt : manualTrade.defaultFeeRate,
      quantity,
    },
    ...(base.noSl ? { sl: entry } : {}),
  };
}

/**
 * The charted coin's open positions as chart drawings. Each carries its
 * size and PnL on its label, an edit button that makes its TP, SL and
 * timeout draggable, and a close button. Editing and closing go through
 * the engine; the drawing only shows what the engine holds.
 */
export function usePositionPlans({
  positions,
  state,
  decimals,
  now,
  mark,
  onChanged,
  onSelect,
}: {
  positions: RuntimeHistoryPosition[];
  state: RuntimeDashboardState | null;
  decimals: number;
  /** Chart time, ms. */
  now: number;
  /** Latest chart price. */
  mark: number | undefined;
  onChanged: () => Promise<void> | void;
  onSelect: (id: string | null) => void;
}): PositionPlansApi {
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const byId = useMemo(
    () => new Map(positions.map((position) => [tradePlan.positionPlanId(position), position])),
    [positions],
  );
  // A position the engine closed meanwhile ends whatever was open for it.
  const current = mode && byId.has(mode.id) ? mode : null;
  const position = current ? byId.get(current.id) : undefined;
  const nameOf = (slug: string) => state?.accounts.find((account) => account.slug === slug)?.name ?? slug;

  const plans = useMemo(
    () =>
      positions.flatMap((item) => {
        const base = drawingOf(item, now);
        if (!base) return [];
        if (current?.kind === "drag" && current.id === base.id) return [current.draft];
        const info = describe(item, nameOf(item.account), decimals, now);
        return [{ ...base, actions: ["info", "drag", "edit", "close"] as TradePlanAction[], info }];
      }),
    // `nameOf` reads `state`, which is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, decimals, now, positions, state],
  );

  const reset = () => {
    setMode(null);
    setError(null);
  };

  const act = (plan: TradePlan, action: TradePlanAction) => {
    const target = byId.get(plan.id);
    if (!target) return false;
    setError(null);
    if (action !== "drag") {
      setMode({ id: plan.id, kind: action === "edit" ? "rules" : action });
      return true;
    }
    const base = drawingOf(target, now);
    if (!base) return true;
    setMode({ draft: { ...base, anchored: true, locked: false, tag: "EDITING" }, id: base.id, kind: "drag" });
    onSelect(base.id);
    return true;
  };

  const change = (update: (draft: TradePlan) => TradePlan) =>
    setMode((value) => (value?.kind === "drag" ? { ...value, draft: update(value.draft) } : value));

  const drag = (next: TradePlan[]) => {
    if (current?.kind !== "drag") return;
    const dragged = next.find((plan) => plan.id === current.id);
    if (!dragged) return;
    const saved = position?.strategy.plan;
    // Moving the right edge is how a timeout is set. A moved retrace line has
    // to be passed again before it closes anything.
    change((draft) => ({
      ...dragged,
      noEnd: dragged.end === draft.end ? draft.noEnd : false,
      retraceArmed: dragged.retrace !== undefined && dragged.retrace === saved?.tpRetracePrice && saved?.tpRetraceArmedAt !== undefined,
    }));
  };

  const draft = current?.kind === "drag" ? current.draft : undefined;
  const invalid =
    draft && position && mark !== undefined
      ? planExit.invalidReason({
          direction: position.direction,
          now,
          plan: { exp: draft.noEnd ? undefined : draft.end, sl: draft.noSl ? undefined : draft.sl, tp: draft.tp[0] },
          price: mark,
        })
      : undefined;
  const add = (level: "tp" | "sl" | "end" | "retrace") => {
    const side = position?.direction === "SHORT" ? -1 : 1;
    const away = (direction: 1 | -1) => (mark ?? 0) * (1 + (direction * side * NEW_LEVEL_PCT) / 100);
    if (level === "retrace") {
      // Halfway from the entry to TP1; without a TP, 1% past the entry on the profit side.
      change((plan) => ({
        ...plan,
        retrace: plan.tp[0] !== undefined ? (plan.entry + plan.tp[0]) / 2 : plan.entry * (1 + (side * NEW_LEVEL_PCT) / 100),
        retraceArmed: false,
      }));
    } else if (level === "end") {
      const end = Math.ceil(Date.now() / 60_000) * 60_000 + NEW_TIMEOUT_MS;
      change((plan) => ({ ...plan, end, noEnd: false }));
    } else if (mark !== undefined) {
      change((plan) => (level === "tp" ? { ...plan, tp: [away(1)] } : { ...plan, noSl: false, sl: away(-1) }));
    }
  };

  /** Runs a request for the active position; on success refreshes and leaves the mode. */
  const send = async (request: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await request();
      await onChanged();
      reset();
      onSelect(null);
    } catch (failure) {
      setError(failureMessage(failure, fallback));
    }
    setBusy(false);
  };

  const save = async () => {
    if (!draft || !position) return;
    await send(
      () =>
        axios.post(endpoints.system.manual.plan, {
          account: position.account,
          direction: position.direction,
          plan: {
            exp: draft.noEnd ? null : draft.end,
            sl: draft.noSl ? null : draft.sl,
            tp: draft.tp[0] ?? null,
            tpRetracePrice: draft.retrace ?? null,
          },
          symbol: position.symbol,
        }),
      "Could not change the plan.",
    );
  };

  const saveEdit = async ({ plan, rules }: PositionEdit) => {
    if (!position || (!plan && !rules)) return;
    const target = { account: position.account, direction: position.direction, symbol: position.symbol };
    await send(async () => {
      if (plan) {
        await axios.post(endpoints.system.manual.plan, {
          ...target,
          plan: {
            exp: plan.exp ?? null,
            sl: plan.sl ?? null,
            tp: plan.tp ?? null,
            tpRetracePrice: plan.tpRetracePrice ?? null,
            ...(plan.coins ? { coins: plan.coins } : {}),
          },
        });
      }
      // A refused plan stops here, so the rules are not saved without it.
      if (rules) await axios.post(endpoints.system.manual.rules, { ...target, ...rules });
    }, "Could not save the changes.");
  };

  const close = async () => {
    if (!position) return;
    await send(
      () =>
        axios.post(endpoints.system.manual.exit, {
          account: position.account,
          direction: position.direction,
          symbol: position.symbol,
        }),
      "Could not close the position.",
    );
  };

  return {
    act,
    active: current && position ? { accountName: nameOf(position.account), invalid, mode: current, position } : undefined,
    busy,
    cancel: () => {
      reset();
      onSelect(null);
    },
    add,
    change,
    close,
    drag,
    error,
    plans,
    save,
    saveEdit,
  };
}
