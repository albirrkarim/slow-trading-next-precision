/**
 * `/live` chart grid: how many charts are shown and what each one shows.
 * Kept in this browser. Pure helpers plus the storage read/write.
 */
import type { IntervalKlines } from "@/lib/exchange";

import type { LiveMarket } from "./binanceLiveSocket";

/** Largest grid offered: 4 columns × 3 rows, 12 charts. */
export const MAX_COLUMNS = 4;
export const MAX_ROWS = 3;

/** What one chart of the grid shows. */
export interface LiveSelection {
  symbol: string;
  interval: IntervalKlines;
  market: LiveMarket;
}

export interface LiveLayout {
  columns: number;
  rows: number;
  /**
   * One selection per chart, row by row. May hold more than the grid shows:
   * shrinking the grid keeps the hidden charts' selections for when it
   * grows again.
   */
  panes: LiveSelection[];
}

const STORAGE_KEY = "precision:live-layout:v1";
/** The single-chart selection saved before the grid existed. */
const LEGACY_KEY = "precision:live-chart:v1";

const DEFAULT_SELECTION: LiveSelection = { interval: "15m", market: "FUTURES", symbol: "BTC" };

function clamp(value: unknown, max: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(1, number)) : 1;
}

/** A stored `{s, i, m}` as a selection, falling back per field. */
function readSelection(raw: unknown, intervals: readonly IntervalKlines[]): LiveSelection {
  const item = (raw && typeof raw === "object" ? raw : {}) as { i?: unknown; m?: unknown; s?: unknown };
  return {
    interval: intervals.includes(item.i as IntervalKlines) ? (item.i as IntervalKlines) : DEFAULT_SELECTION.interval,
    market: item.m === "SPOT" ? "SPOT" : "FUTURES",
    symbol: typeof item.s === "string" && item.s ? item.s : DEFAULT_SELECTION.symbol,
  };
}

/**
 * Panes extended to `count`: each new chart takes the first suggested coin
 * no chart shows yet, with the first chart's timeframe and market.
 */
function fill(panes: LiveSelection[], count: number, coins: string[]): LiveSelection[] {
  const next = panes.length > 0 ? [...panes] : [DEFAULT_SELECTION];
  while (next.length < count) {
    const used = new Set(next.map((pane) => pane.symbol));
    const symbol = coins.find((coin) => !used.has(coin)) ?? next[0].symbol;
    next.push({ ...next[0], symbol });
  }
  return next;
}

/** The layout resized to a new grid, with charts added as needed. */
function resize(layout: LiveLayout, columns: number, rows: number, coins: string[]): LiveLayout {
  const size = { columns: clamp(columns, MAX_COLUMNS), rows: clamp(rows, MAX_ROWS) };
  return { ...size, panes: fill(layout.panes, size.columns * size.rows, coins) };
}

/**
 * The saved layout, else the older single-chart selection as a 1 × 1 grid,
 * else the default. `linkedSymbol` (from an alert link) replaces the first
 * chart's coin.
 */
function read(intervals: readonly IntervalKlines[], linkedSymbol: string): LiveLayout {
  const parse = (key: string): unknown => {
    try {
      return JSON.parse(window.localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  };
  const saved = parse(STORAGE_KEY) as { c?: unknown; r?: unknown; p?: unknown } | null;
  const panes = Array.isArray(saved?.p)
    ? saved.p.map((pane) => readSelection(pane, intervals))
    : [readSelection(parse(LEGACY_KEY), intervals)];
  const layout: LiveLayout = {
    columns: clamp(saved?.c, MAX_COLUMNS),
    panes: fill(panes, 1, []),
    rows: clamp(saved?.r, MAX_ROWS),
  };
  layout.panes = fill(layout.panes, layout.columns * layout.rows, []);
  if (linkedSymbol) layout.panes[0] = { ...layout.panes[0], symbol: linkedSymbol };
  return layout;
}

function write(layout: LiveLayout): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        c: layout.columns,
        p: layout.panes.map((pane) => ({ i: pane.interval, m: pane.market, s: pane.symbol })),
        r: layout.rows,
      }),
    );
  } catch {
    // Storage unavailable — the layout simply won't persist.
  }
}

const liveLayout = { read, resize, write } as const;

export default liveLayout;
