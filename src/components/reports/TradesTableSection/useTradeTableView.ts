"use client";

import { useSyncExternalStore } from "react";

/** Optional parts of a trade-history row the viewer can show or hide. */
export interface TradeTableView {
  /** Entry-feature preview under the PnL sparkline. */
  feature: boolean;
  /** Editable notes field in the Exit cell. */
  notes: boolean;
  /** Entry and exit audit messages. */
  messages: boolean;
  /** Entry and exit vPoint ids. */
  vPointId: boolean;
  /** Average entry price and exit price of the coin. */
  price: boolean;
  /** R column: final PnL per unit of max drawdown. */
  heatRatio: boolean;
}

export const TRADE_TABLE_VIEW_DEFAULT: TradeTableView = {
  feature: false,
  heatRatio: true,
  messages: true,
  notes: false,
  price: false,
  vPointId: false,
};

const STORAGE_KEY = "precision:trade-history-view:v1";
const listeners = new Set<() => void>();
let cache: TradeTableView | undefined;

/** Stored view (compact 0/1 flags), falling back to the defaults per flag. */
function read(): TradeTableView {
  if (cache) return cache;
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    const flag = (value: unknown, fallback: boolean) =>
      value === 1 ? true : value === 0 ? false : fallback;
    cache = {
      feature: flag(raw?.f, TRADE_TABLE_VIEW_DEFAULT.feature),
      heatRatio: flag(raw?.r, TRADE_TABLE_VIEW_DEFAULT.heatRatio),
      messages: flag(raw?.m, TRADE_TABLE_VIEW_DEFAULT.messages),
      notes: flag(raw?.n, TRADE_TABLE_VIEW_DEFAULT.notes),
      price: flag(raw?.p, TRADE_TABLE_VIEW_DEFAULT.price),
      vPointId: flag(raw?.v, TRADE_TABLE_VIEW_DEFAULT.vPointId),
    };
  } catch {
    cache = TRADE_TABLE_VIEW_DEFAULT;
  }
  return cache;
}

function write(view: TradeTableView): void {
  cache = view;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        f: Number(view.feature),
        m: Number(view.messages),
        n: Number(view.notes),
        p: Number(view.price),
        r: Number(view.heatRatio),
        v: Number(view.vPointId),
      }),
    );
  } catch {
    // Storage unavailable — the choice lasts until the page reloads.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Which optional row parts every trade-history table shows, remembered in
 * this browser and shared live between tables on the page.
 */
export function useTradeTableView(): [TradeTableView, (patch: Partial<TradeTableView>) => void] {
  const view = useSyncExternalStore(subscribe, read, () => TRADE_TABLE_VIEW_DEFAULT);
  return [view, (patch) => write({ ...read(), ...patch })];
}
