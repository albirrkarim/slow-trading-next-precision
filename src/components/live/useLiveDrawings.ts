"use client";

import axios from "axios";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { endpoints } from "@/components/endpoints";
import liveDrawings, { type ChartMeasure, type CoinDrawings, type LiveDrawings } from "@/lib/system/utils/ui/live-drawings";
import tradePlan, { type TradePlan } from "@/lib/system/utils/ui/trade-plan";

// PROD:LIVE_DRAWINGS — one store for the whole page, so every chart of a
// coin shows the same drawings. Signed in, they live on the server; signed
// out, in this browser. The browser's copy moves to the server once.

const LOCAL_KEY = "precision:live-drawings:v1";
/** Where drawings were kept before they moved to the server: plans only. */
const LEGACY_KEY = "precision:live-plans:v1";
/** Edits within this long go to the server as one write. */
const WRITE_DELAY_MS = 400;

let all: LiveDrawings = {};
let source: "server" | "browser" | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const writes = new Map<string, ReturnType<typeof setTimeout>>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function readBrowser(): LiveDrawings {
  const parse = (key: string) => {
    try {
      return liveDrawings.fromBrowser(JSON.parse(window.localStorage.getItem(key) ?? "null"));
    } catch {
      return {};
    }
  };
  const result = parse(LOCAL_KEY);
  for (const [coin, drawings] of Object.entries(parse(LEGACY_KEY))) {
    result[coin] = liveDrawings.merge(result[coin] ?? liveDrawings.EMPTY, drawings);
  }
  return result;
}

function writeBrowser(): void {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable — drawings live until the page reloads.
  }
}

function clearBrowser(): void {
  try {
    window.localStorage.removeItem(LOCAL_KEY);
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    // Nothing to clear.
  }
}

async function put(coin: string): Promise<void> {
  const drawings = all[coin] ?? liveDrawings.EMPTY;
  await axios.put(endpoints.system.drawings, { measures: drawings.measures, plans: drawings.plans, symbol: coin });
}

/**
 * Reads the server's drawings, moving the browser's in once; without a
 * reachable server (signed out) the browser's copy is used.
 */
async function load(): Promise<void> {
  try {
    const res = await axios.get<{ drawings: unknown }>(endpoints.system.drawings);
    const server = liveDrawings.normalize(res.data.drawings);
    const browser = readBrowser();
    const moved = Object.keys(browser).filter((coin) => {
      const merged = liveDrawings.merge(server[coin] ?? liveDrawings.EMPTY, browser[coin]);
      const grew =
        merged.plans.length !== (server[coin]?.plans.length ?? 0) ||
        merged.measures.length !== (server[coin]?.measures.length ?? 0);
      server[coin] = merged;
      return grew;
    });
    all = server;
    source = "server";
    notify();
    // The browser's copy is only dropped once the server holds it.
    await Promise.all(moved.map(put));
    clearBrowser();
  } catch {
    if (source === "server") return;
    all = readBrowser();
    source = "browser";
    notify();
  }
}

function ensureLoaded(): Promise<void> {
  loading ??= load();
  return loading;
}

/** Saves one coin's drawings: to the server shortly after the last edit, or to the browser. */
function save(coin: string, drawings: CoinDrawings): void {
  all = { ...all, [coin]: drawings };
  notify();
  if (source !== "server") {
    writeBrowser();
    return;
  }
  clearTimeout(writes.get(coin));
  writes.set(
    coin,
    setTimeout(() => {
      writes.delete(coin);
      // A failed write keeps the drawing on screen; the next edit or reload tries again.
      put(coin).catch(() => undefined);
    }, WRITE_DELAY_MS),
  );
}

/** Takes the server's latest copy (another device may have drawn), unless an edit is on its way. */
async function refresh(): Promise<void> {
  if (source !== "server" || writes.size > 0) return;
  try {
    const res = await axios.get<{ drawings: unknown }>(endpoints.system.drawings);
    if (writes.size > 0) return;
    all = liveDrawings.normalize(res.data.drawings);
    notify();
  } catch {
    // Keep what is shown.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void ensureLoaded();
  if (listeners.size === 1) window.addEventListener("focus", refresh);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("focus", refresh);
  };
}

const NO_DRAWINGS: LiveDrawings = {};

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
  const drawings = useSyncExternalStore(subscribe, () => all, () => NO_DRAWINGS)[symbol] ?? liveDrawings.EMPTY;
  const [selectedId, select] = useState<string | null>(null);

  // An alert link's plan arrives drawn and selected, once the store has loaded.
  useEffect(() => {
    let active = true;
    void ensureLoaded().then(() => {
      const linked = active ? takeLinkedPlan(symbol) : undefined;
      if (!linked) return;
      const current = all[symbol] ?? liveDrawings.EMPTY;
      save(symbol, { ...current, plans: [...current.plans, linked] });
      select(linked.id);
    });
    return () => {
      active = false;
    };
  }, [symbol]);

  const setAll = useCallback(
    (plans: TradePlan[]) => save(symbol, { ...(all[symbol] ?? liveDrawings.EMPTY), plans }),
    [symbol],
  );
  const setMeasures = useCallback(
    (measures: ChartMeasure[]) => save(symbol, { ...(all[symbol] ?? liveDrawings.EMPTY), measures }),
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
