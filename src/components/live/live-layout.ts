/**
 * `/live` chart grid: how many charts are shown and what each one shows.
 * Stored in the chart workspace (`grid` in `prod/layout.json`); these pure
 * helpers convert it to and from what the page uses.
 */
import type { IntervalKlines } from "@/lib/exchange";
import { MAX_COLUMNS, MAX_ROWS, type StoredGrid } from "@/lib/system/utils/ui/layout-file";

import type { LiveMarket } from "./binanceLiveSocket";

export { MAX_COLUMNS, MAX_ROWS };

/** What one chart of the grid shows. */
export interface LiveSelection {
  symbol: string;
  interval: IntervalKlines;
  market: LiveMarket;
  /** Price axis collapsed (true) or shown (false); unset follows the chart's width. */
  axisCollapsed?: boolean;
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

const DEFAULT_SELECTION: LiveSelection = { interval: "15m", market: "FUTURES", symbol: "BTC" };

function clamp(value: unknown, max: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(1, number)) : 1;
}

/** A stored `{s, i, m, ax}` as a selection, falling back per field. */
function readSelection(raw: unknown, intervals: readonly IntervalKlines[]): LiveSelection {
  const item = (raw && typeof raw === "object" ? raw : {}) as { ax?: unknown; i?: unknown; m?: unknown; s?: unknown };
  return {
    interval: intervals.includes(item.i as IntervalKlines) ? (item.i as IntervalKlines) : DEFAULT_SELECTION.interval,
    market: item.m === "SPOT" ? "SPOT" : "FUTURES",
    symbol: typeof item.s === "string" && item.s ? item.s : DEFAULT_SELECTION.symbol,
    ...(item.ax === 1 || item.ax === 0 ? { axisCollapsed: item.ax === 1 } : {}),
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
    // A new position starts with the axis following its width.
    const { axisCollapsed: _axis, ...first } = next[0];
    next.push({ ...first, symbol });
  }
  return next;
}

/** The layout resized to a new grid, with charts added as needed. */
function resize(layout: LiveLayout, columns: number, rows: number, coins: string[]): LiveLayout {
  const size = { columns: clamp(columns, MAX_COLUMNS), rows: clamp(rows, MAX_ROWS) };
  return { ...size, panes: fill(layout.panes, size.columns * size.rows, coins) };
}

/**
 * The stored grid as the page uses it, else one default chart.
 * `linkedSymbol` (from an alert link) replaces the first chart's coin.
 */
function fromStored(stored: StoredGrid | null, intervals: readonly IntervalKlines[], linkedSymbol: string): LiveLayout {
  const panes = stored ? stored.p.map((pane) => readSelection(pane, intervals)) : [];
  const layout: LiveLayout = {
    columns: clamp(stored?.c, MAX_COLUMNS),
    panes: fill(panes, 1, []),
    rows: clamp(stored?.r, MAX_ROWS),
  };
  layout.panes = fill(layout.panes, layout.columns * layout.rows, []);
  if (linkedSymbol) layout.panes[0] = { ...layout.panes[0], symbol: linkedSymbol };
  return layout;
}

/** The layout in its stored form. */
function toStored(layout: LiveLayout): StoredGrid {
  return {
    c: layout.columns,
    p: layout.panes.map((pane) => ({
      i: pane.interval,
      m: pane.market,
      s: pane.symbol,
      ...(pane.axisCollapsed === undefined ? {} : { ax: pane.axisCollapsed ? 1 : 0 }),
    })),
    r: layout.rows,
  };
}

const liveLayout = { fromStored, resize, toStored } as const;

export default liveLayout;
