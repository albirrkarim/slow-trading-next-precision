/**
 * The operator's chart workspace, stored as one file (`prod/layout.json`):
 * the /live grid, the indicator list shared by every chart, and the /live
 * drawings per coin. A chart preference only — nothing here reaches the
 * engine. Pure: parsing untrusted copies, so the server and the browser
 * agree on one shape.
 *
 * ```json
 * { "v": 1,
 *   "grid": { "c": 2, "r": 2, "p": [{ "s": "SOL", "m": "FUTURES", "i": "5m", "ax": 1 }] },
 *   "ind": { "v": 1, "w": [], "t": [], "m": [] },
 *   "draw": { "SOL": { "plans": [], "measures": [] } } }
 * ```
 */
import chartIndicators from "./chart-indicators";
import liveDrawings, { type CoinDrawings, type LiveDrawings } from "./live-drawings";

/** Largest grid offered: 4 columns × 3 rows, 12 charts. */
export const MAX_COLUMNS = 4;
export const MAX_ROWS = 3;

/** One grid position: what its chart shows. */
export interface StoredPane {
  /** Base coin, `SOL`. */
  s: string;
  m: "FUTURES" | "SPOT";
  /** Timeframe, `5m`. */
  i: string;
  /** Price axis: 1 collapsed, 0 shown; absent follows the chart's width. */
  ax?: 0 | 1;
}

export interface StoredGrid {
  c: number;
  r: number;
  /**
   * Positions row by row. May hold more than the grid shows: a smaller grid
   * keeps the hidden positions for when it grows again.
   */
  p: StoredPane[];
}

/** The indicator list in its compact stored form. */
export type StoredIndicators = ReturnType<typeof chartIndicators.stored.encode>;

export interface LayoutFile {
  v: 1;
  grid?: StoredGrid;
  ind?: StoredIndicators;
  draw: LiveDrawings;
}

/** A change to one or more sections; `draw` replaces one coin's drawings. */
export interface LayoutPatch {
  grid?: unknown;
  ind?: unknown;
  draw?: { symbol: string; plans?: unknown; measures?: unknown };
}

function clamp(value: unknown, max: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(1, number)) : 1;
}

/** One stored position, or undefined when it names no usable coin. */
function normalizePane(raw: unknown): StoredPane | undefined {
  const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const symbol = liveDrawings.coinOf(String(item.s ?? ""));
  if (!/^[A-Z0-9]{1,20}$/.test(symbol)) return undefined;
  const interval = typeof item.i === "string" && /^\d{1,3}[mhdwM]$/.test(item.i) ? item.i : "15m";
  return {
    i: interval,
    m: item.m === "SPOT" ? "SPOT" : "FUTURES",
    s: symbol,
    ...(item.ax === 1 || item.ax === 0 ? { ax: item.ax } : {}),
  };
}

/** The grid, or undefined when `raw` holds no usable position. */
function normalizeGrid(raw: unknown): StoredGrid | undefined {
  const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const panes = Array.isArray(item.p)
    ? item.p.map(normalizePane).filter((pane): pane is StoredPane => Boolean(pane)).slice(0, MAX_COLUMNS * MAX_ROWS)
    : [];
  if (panes.length === 0) return undefined;
  return { c: clamp(item.c, MAX_COLUMNS), p: panes, r: clamp(item.r, MAX_ROWS) };
}

/** The indicator list cleaned to its stored form, or undefined when `raw` is not one. */
function normalizeIndicators(raw: unknown): StoredIndicators | undefined {
  return chartIndicators.stored.isStored(raw)
    ? chartIndicators.stored.encode(chartIndicators.stored.decode(raw))
    : undefined;
}

/** A stored layout file, cleaned; anything unusable is dropped. */
function normalize(raw: unknown): LayoutFile {
  const item = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const grid = normalizeGrid(item.grid);
  const ind = normalizeIndicators(item.ind);
  return {
    v: 1,
    ...(grid ? { grid } : {}),
    ...(ind ? { ind } : {}),
    draw: liveDrawings.normalize(item.draw),
  };
}

/**
 * The layout built from the files used before `layout.json`: the indicator
 * list (`chart-indicators.json`) and the drawings (`live-drawings.json`).
 */
function fromLegacy({ indicators, drawings }: { indicators: unknown; drawings: unknown }): LayoutFile {
  return normalize({ draw: drawings, ind: indicators });
}

/** The layout with one coin's drawings replaced; a coin left without any is removed. */
function withCoin(layout: LayoutFile, symbol: string, drawings: CoinDrawings): LayoutFile {
  const coin = liveDrawings.coinOf(symbol);
  const next = liveDrawings.normalizeCoin(drawings);
  const draw = { ...layout.draw };
  if (liveDrawings.isEmpty(next)) delete draw[coin];
  else draw[coin] = next;
  return { ...layout, draw };
}

/**
 * The layout with a patch applied: each section present in the patch is
 * replaced, cleaned; `draw` replaces only the named coin. A grid or list that
 * is not usable leaves the stored one as it was.
 */
function apply(layout: LayoutFile, patch: LayoutPatch): LayoutFile {
  let next = layout;
  const grid = patch.grid === undefined ? undefined : normalizeGrid(patch.grid);
  if (grid) next = { ...next, grid };
  const ind = patch.ind === undefined ? undefined : normalizeIndicators(patch.ind);
  if (ind) next = { ...next, ind };
  if (patch.draw) {
    next = withCoin(next, patch.draw.symbol, {
      measures: patch.draw.measures as never,
      plans: patch.draw.plans as never,
    });
  }
  return next;
}

const layoutFile = {
  EMPTY: { draw: {}, v: 1 } as LayoutFile,
  apply,
  fromLegacy,
  grid: { normalize: normalizeGrid },
  indicators: { normalize: normalizeIndicators },
  normalize,
} as const;

export default layoutFile;
