"use client";

import { useCallback, useEffect, useState } from "react";

import tradePlan, { type TradePlan } from "@/lib/system/utils/ui/trade-plan";

const STORAGE_KEY = "precision:live-plans:v1";

/** Every coin's drawn plans, `{ [symbol]: TradePlan[] }`, from browser storage. */
function readAll(): Record<string, unknown> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/**
 * Charts on this page showing a coin, told when its plans change: two
 * charts of one coin (say 15m and 1h) must draw the same plans.
 */
const listeners = new Set<(symbol: string, plans: TradePlan[]) => void>();

function write(symbol: string, plans: TradePlan[]): void {
  try {
    const all = readAll();
    if (plans.length) all[symbol] = plans;
    else delete all[symbol];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable — plans live until the page reloads.
  }
  listeners.forEach((listener) => listener(symbol, plans));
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

export interface TradePlanStore {
  plans: TradePlan[];
  selected: TradePlan | undefined;
  selectedId: string | null;
  select: (id: string | null) => void;
  /** Replaces the coin's whole plan list (drag release). */
  setAll: (plans: TradePlan[]) => void;
  add: (plan: TradePlan) => void;
  replace: (plan: TradePlan) => void;
  remove: (id: string) => void;
}

/**
 * Visual-only trade plans for one coin, shared across intervals, markets
 * and every chart of that coin on the page, and kept in this browser only.
 */
export function useTradePlanStore(symbol: string): TradePlanStore {
  const [initial] = useState(() => {
    const stored = tradePlan.sanitize(readAll()[symbol]);
    const linked = takeLinkedPlan(symbol);
    if (!linked) return { plans: stored, selectedId: null };
    // An alert link's plan arrives drawn and selected, ready to review.
    write(symbol, [...stored, linked]);
    return { plans: [...stored, linked], selectedId: linked.id };
  });
  const [plans, setPlans] = useState<TradePlan[]>(initial.plans);
  const [selectedId, select] = useState<string | null>(initial.selectedId);

  useEffect(() => {
    const listener = (changed: string, next: TradePlan[]) => {
      if (changed === symbol) setPlans(next);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [symbol]);

  const setAll = useCallback(
    (next: TradePlan[]) => {
      setPlans(next);
      write(symbol, next);
    },
    [symbol],
  );

  return {
    add: (plan) => {
      setAll([...plans, plan]);
      select(plan.id);
    },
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
  };
}
