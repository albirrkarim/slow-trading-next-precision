"use client";

import axios from "axios";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import { endpoints } from "@/components/endpoints";
import type { FeatureIndicatorDefs } from "@/lib/features/indicators";
import chartIndicators, {
  type ChartIndicatorsConfig,
  type EmaChartConfig,
  type SupertrendChartConfig,
  type VPointSourceConfig,
  type VwapIndicatorConfig,
} from "@/lib/system/utils/ui/chart-indicators";

export type ChartIndicatorsApi = ReturnType<typeof useChartIndicators>;

// PROD:CHART_INDICATORS_STORAGE — one indicator list for every chart on the
// page. Signed in, it lives on the server (prod/chart-indicators.json), so it
// follows the operator across browsers and storage syncs; signed out, in this
// browser. The browser's list moves to the server once, when the server has none.

/** Edits within this long go to the server as one write. */
const WRITE_DELAY_MS = 400;

let current: ChartIndicatorsConfig | null = null;
let storedOn: "server" | "browser" | null = null;
let loading: Promise<void> | null = null;
let pendingWrite: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

/** What the charts show: the loaded list, else the browser's until the server answers. */
function snapshot(): ChartIndicatorsConfig {
  current ??= chartIndicators.load();
  return current;
}

async function put(config: ChartIndicatorsConfig): Promise<void> {
  await axios.put(endpoints.system.chartIndicators, { config: chartIndicators.stored.encode(config) });
}

/**
 * Reads the server's list. When the server has none yet, the browser's list
 * is moved to it; without a reachable server (signed out) the browser's is used.
 */
async function load(): Promise<void> {
  try {
    const res = await axios.get<{ config: unknown }>(endpoints.system.chartIndicators);
    const browser = chartIndicators.stored.loadBrowser();
    storedOn = "server";
    if (chartIndicators.stored.isStored(res.data.config)) {
      current = chartIndicators.stored.decode(res.data.config);
      notify();
    } else if (browser) {
      current = browser;
      notify();
      await put(browser);
    }
    // The browser's copy is only dropped once the server holds a list.
    if (browser) chartIndicators.stored.clearBrowser();
  } catch {
    if (storedOn === "server") return;
    storedOn = "browser";
  }
}

function ensureLoaded(): Promise<void> {
  loading ??= load();
  return loading;
}

/** Takes the server's latest list (another device may have changed it), unless an edit is on its way. */
async function refresh(): Promise<void> {
  if (storedOn !== "server" || pendingWrite) return;
  try {
    const res = await axios.get<{ config: unknown }>(endpoints.system.chartIndicators);
    if (pendingWrite || !chartIndicators.stored.isStored(res.data.config)) return;
    current = chartIndicators.stored.decode(res.data.config);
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

/** Applies an edit for every chart and saves it: to the server shortly after the last edit, or to the browser. */
function change(fn: (prev: ChartIndicatorsConfig) => ChartIndicatorsConfig): void {
  current = fn(snapshot());
  notify();
  if (storedOn !== "server") {
    chartIndicators.save(current);
    return;
  }
  if (pendingWrite) clearTimeout(pendingWrite);
  pendingWrite = setTimeout(() => {
    pendingWrite = null;
    // A failed write keeps the list on screen; the next edit or reload tries again.
    if (current) put(current).catch(() => undefined);
  }, WRITE_DELAY_MS);
}

const SERVER_SNAPSHOT = chartIndicators.DEFAULT;

/** The indicator list shared by every chart, with its edit actions. */
export function useChartIndicators() {
  const config = useSyncExternalStore(subscribe, snapshot, () => SERVER_SNAPSHOT);
  const update = useCallback(
    (fn: (prev: ChartIndicatorsConfig) => ChartIndicatorsConfig) => change(fn),
    [],
  );

  const actions = useMemo(
    () => ({
      setVPoints: (vPoints: boolean) =>
        update((prev) => ({ ...prev, vPoints })),
      setPlan: (plan: boolean) => update((prev) => ({ ...prev, plan })),
      setLabels: (labels: boolean) => update((prev) => ({ ...prev, labels })),
      updateVPointSource: (patch: Partial<VPointSourceConfig>) =>
        update((prev) => ({ ...prev, vPointSource: { ...prev.vPointSource, ...patch } })),
      addVwap: () =>
        update((prev) => ({
          ...prev,
          vwaps: [...prev.vwaps, chartIndicators.vwap.create(prev.vwaps)],
        })),
      updateVwap: (id: string, patch: Partial<VwapIndicatorConfig>) =>
        update((prev) => ({
          ...prev,
          vwaps: prev.vwaps.map((item) =>
            item.id === id ? { ...item, ...patch } : item,
          ),
        })),
      duplicateVwap: (id: string) =>
        update((prev) => {
          const source = prev.vwaps.find((item) => item.id === id);
          if (!source) return prev;
          const { id: _id, color: _color, ...rest } = source;
          return {
            ...prev,
            vwaps: [...prev.vwaps, chartIndicators.vwap.create(prev.vwaps, rest)],
          };
        }),
      removeVwap: (id: string) =>
        update((prev) => ({
          ...prev,
          vwaps: prev.vwaps.filter((item) => item.id !== id),
        })),
      addSupertrend: () =>
        update((prev) => ({
          ...prev,
          supertrends: [...prev.supertrends, chartIndicators.supertrend.create()],
        })),
      updateSupertrend: (id: string, patch: Partial<SupertrendChartConfig>) =>
        update((prev) => ({
          ...prev,
          supertrends: prev.supertrends.map((item) =>
            item.id === id ? { ...item, ...patch } : item,
          ),
        })),
      duplicateSupertrend: (id: string) =>
        update((prev) => {
          const source = prev.supertrends.find((item) => item.id === id);
          if (!source) return prev;
          const { id: _id, ...rest } = source;
          return {
            ...prev,
            supertrends: [...prev.supertrends, chartIndicators.supertrend.create(rest)],
          };
        }),
      removeSupertrend: (id: string) =>
        update((prev) => ({
          ...prev,
          supertrends: prev.supertrends.filter((item) => item.id !== id),
        })),
      addEma: () =>
        update((prev) => ({
          ...prev,
          emas: [...prev.emas, chartIndicators.ema.create(prev)],
        })),
      updateEma: (id: string, patch: Partial<EmaChartConfig>) =>
        update((prev) => ({
          ...prev,
          emas: prev.emas.map((item) =>
            item.id === id ? { ...item, ...patch } : item,
          ),
        })),
      duplicateEma: (id: string) =>
        update((prev) => {
          const source = prev.emas.find((item) => item.id === id);
          if (!source) return prev;
          const { id: _id, color: _color, ...rest } = source;
          return { ...prev, emas: [...prev.emas, chartIndicators.ema.create(prev, rest)] };
        }),
      removeEma: (id: string) =>
        update((prev) => ({
          ...prev,
          emas: prev.emas.filter((item) => item.id !== id),
        })),
      /** Adds chart instances mirroring captured feature definitions. */
      addFromDefs: (defs: FeatureIndicatorDefs) =>
        update((prev) => {
          const added = chartIndicators.fromDefs(defs, prev);
          return {
            ...prev,
            vwaps: [...prev.vwaps, ...added.vwaps],
            supertrends: [...prev.supertrends, ...added.supertrends],
            emas: [...prev.emas, ...added.emas],
          };
        }),
    }),
    [update],
  );

  return { config, ...actions };
}
