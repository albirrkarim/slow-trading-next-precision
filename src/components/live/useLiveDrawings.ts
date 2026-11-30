"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import layoutStore from "@/components/charts/layout-store";
import liveDrawings, { type ChartMeasure, type CoinDrawings, type LiveDrawings } from "@/lib/system/utils/ui/live-drawings";
import tradePlan, { type TradePlan } from "@/lib/system/utils/ui/trade-plan";

// PROD:LIVE_DRAWINGS — the coin's drawings come from the chart workspace
// store (`prod/layout.json` while signed in), so every chart of a coin shows
// the same ones.

const selectDrawings = () => layoutStore.snapshot().draw;
const NO_DRAWINGS: LiveDrawings = {};

/** Replaces one coin's drawings. */
function save(coin: string, drawings: CoinDrawings): void {
  layoutStore.drawings.set(coin, drawings);
}

/** Query keys of an alert link that describe its suggested plan. */
const LINK_PLAN_KEYS = ["dir", "entry", "tp", "sl", "expH"];

/**
 * The plan an alert link asked to draw for this coin, taken once: its query
 * keys are removed from the address so a reload does not draw it again.
 */
function takeLinkedPlan(symbol: string): TradePlan | undefined {
  const url = new URL(window.location.href);
  if (url.searchParams.get("symbol")?.toUpperCase() !== symbol) return undefined;
  const plan = tradePlan.fromQuery(url.searchParams, Date.now());
  if (!plan) return undefined;
  for (const key of LINK_PLAN_KEYS) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url);
  return plan;
}

export interface LiveDrawingsStore {
  plans: TradePlan[];
  selected: TradePlan | undefined;
  selectedId: string | null;
  select: (id: string | null) => void;
  /** Replaces the coin's whole plan list (drag release). */
  setAll: (plans: TradePlan[]) => void;
  add: (plan: TradePlan) => void;
  replace: (plan: TradePlan) => void;
  remove: (id: string) => void;
  measures: ChartMeasure[];
  /** Replaces the coin's saved measurements. */
  setMeasures: (measures: ChartMeasure[]) => void;
}

/** One coin's drawings: trade plans and saved measurements, and which plan is selected. */
export function useLiveDrawings(symbol: string): LiveDrawingsStore {
  const all = useSyncExternalStore(layoutStore.subscribe, selectDrawings, () => NO_DRAWINGS);
  const drawings = all[symbol] ?? liveDrawings.EMPTY;
  const [selectedId, select] = useState<string | null>(null);

  // An alert link's plan arrives drawn and selected, once the store has loaded.
  useEffect(() => {
    let active = true;
    void layoutStore.ensureLoaded().then(() => {
      const linked = active ? takeLinkedPlan(symbol) : undefined;
      if (!linked) return;
      const current = layoutStore.snapshot().draw[symbol] ?? liveDrawings.EMPTY;
      save(symbol, { ...current, plans: [...current.plans, linked] });
      select(linked.id);
    });
    return () => {
      active = false;
    };
  }, [symbol]);

  const setAll = useCallback(
    (plans: TradePlan[]) => save(symbol, { ...(layoutStore.snapshot().draw[symbol] ?? liveDrawings.EMPTY), plans }),
    [symbol],
  );
  const setMeasures = useCallback(
    (measures: ChartMeasure[]) => save(symbol, { ...(layoutStore.snapshot().draw[symbol] ?? liveDrawings.EMPTY), measures }),
    [symbol],
  );
  const { plans } = drawings;

  return {
    add: (plan) => {
      setAll([...plans, plan]);
      select(plan.id);
    },
    measures: drawings.measures,
    plans,
    remove: (id) => {
      setAll(plans.filter((plan) => plan.id !== id));
      if (selectedId === id) select(null);
    },
    replace: (next) => setAll(plans.map((plan) => (plan.id === next.id ? next : plan))),
    select,
    selected: plans.find((plan) => plan.id === selectedId),
    selectedId,
    setAll,
    setMeasures,
  };
}
