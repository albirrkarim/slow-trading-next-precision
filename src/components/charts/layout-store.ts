"use client";

import axios from "axios";

import { endpoints } from "@/components/endpoints";
import chartIndicators, { type ChartIndicatorsConfig } from "@/lib/system/utils/ui/chart-indicators";
import layoutFile, { type LayoutPatch, type StoredEntry, type StoredGrid } from "@/lib/system/utils/ui/layout-file";
import liveDrawings, { type CoinDrawings, type LiveDrawings } from "@/lib/system/utils/ui/live-drawings";

// PROD:LAYOUT_STORAGE — one store for the operator's chart workspace: the
// /live grid, the indicator list every chart shares, and the /live drawings.
// Signed in, it lives on the server in `prod/layout.json`; signed out, in
// this browser. What this browser kept before moves to the server once.

/** The /live grid kept in the browser, and the single-chart selection before the grid. */
const GRID_KEY = "precision:live-layout:v1";
const GRID_LEGACY_KEY = "precision:live-chart:v1";
/** The /live drawings kept in the browser, and the plans-only format before them. */
const DRAW_KEY = "precision:live-drawings:v1";
const DRAW_LEGACY_KEY = "precision:live-plans:v1";
/** Edits within this long go to the server as one write. */
const WRITE_DELAY_MS = 400;

export interface ChartLayout {
  /** The /live grid; null until one was saved. */
  grid: StoredGrid | null;
  /** The indicator list every chart shares. */
  ind: ChartIndicatorsConfig;
  /** The /live drawings, per coin. */
  draw: LiveDrawings;
  /** The /live entry form's last used account, size and exit choice; null until one was saved. */
  entry: StoredEntry | null;
}

const SERVER_SNAPSHOT: ChartLayout = { draw: {}, entry: null, grid: null, ind: chartIndicators.DEFAULT };

let state: ChartLayout | null = null;
let storedOn: "server" | "browser" | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
/** Writes waiting to go to the server, by section (`grid`, `ind`, `draw:SOL`). */
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function readJson(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable — the change lives until the page reloads.
  }
}

/** What this browser kept: the grid, the indicator list (undefined when none), the drawings. */
function readBrowser(): { grid: StoredGrid | null; ind: ChartIndicatorsConfig | undefined; draw: LiveDrawings } {
  const legacyPane = readJson(GRID_LEGACY_KEY);
  const grid =
    layoutFile.grid.normalize(readJson(GRID_KEY)) ??
    (legacyPane ? layoutFile.grid.normalize({ c: 1, p: [legacyPane], r: 1 }) : undefined) ??
    null;
  const draw = liveDrawings.fromBrowser(readJson(DRAW_KEY));
  for (const [coin, drawings] of Object.entries(liveDrawings.fromBrowser(readJson(DRAW_LEGACY_KEY)))) {
    draw[coin] = liveDrawings.merge(draw[coin] ?? liveDrawings.EMPTY, drawings);
  }
  return { draw, grid, ind: chartIndicators.stored.loadBrowser() };
}

function clearBrowser(): void {
  try {
    for (const key of [GRID_KEY, GRID_LEGACY_KEY, DRAW_KEY, DRAW_LEGACY_KEY]) window.localStorage.removeItem(key);
  } catch {
    // Nothing to clear.
  }
  chartIndicators.stored.clearBrowser();
}

/** The workspace the charts show; the browser's copy until the server answers. */
function snapshot(): ChartLayout {
  if (!state) {
    const browser = readBrowser();
    // The entry form's choices are only kept on the server: entering needs a sign-in.
    state = { draw: browser.draw, entry: null, grid: browser.grid, ind: browser.ind ?? chartIndicators.DEFAULT };
  }
  return state;
}

/** The server's stored layout, as the charts use it. */
function fromServer(raw: unknown): {
  grid: StoredGrid | null;
  ind: ChartIndicatorsConfig | undefined;
  draw: LiveDrawings;
  entry: StoredEntry | null;
} {
  const file = layoutFile.normalize(raw);
  return {
    draw: file.draw,
    entry: file.entry ?? null,
    grid: file.grid ?? null,
    ind: file.ind ? chartIndicators.stored.decode(file.ind) : undefined,
  };
}

async function put(patch: LayoutPatch): Promise<void> {
  await axios.put(endpoints.system.layout, patch);
}

function drawPatch(coin: string): LayoutPatch {
  const drawings = snapshot().draw[coin] ?? liveDrawings.EMPTY;
  return { draw: { measures: drawings.measures, plans: drawings.plans, symbol: coin } };
}

/**
 * Reads the server's layout. A section the server has wins; one it lacks
 * takes this browser's copy (drawings are merged per coin), which is then
 * written to the server. Without a reachable server (signed out) the
 * browser's copy is used.
 */
async function load(): Promise<void> {
  try {
    const res = await axios.get<{ layout: unknown }>(endpoints.system.layout);
    const server = fromServer(res.data.layout);
    const browser = readBrowser();
    const moves: LayoutPatch[] = [];
    const draw = { ...server.draw };
    for (const [coin, drawings] of Object.entries(browser.draw)) {
      const merged = liveDrawings.merge(draw[coin] ?? liveDrawings.EMPTY, drawings);
      const grew =
        merged.plans.length !== (draw[coin]?.plans.length ?? 0) ||
        merged.measures.length !== (draw[coin]?.measures.length ?? 0);
      draw[coin] = merged;
      if (grew) moves.push({ draw: { measures: merged.measures, plans: merged.plans, symbol: coin } });
    }
    if (!server.grid && browser.grid) moves.push({ grid: browser.grid });
    if (!server.ind && browser.ind) moves.push({ ind: chartIndicators.stored.encode(browser.ind) });
    state = {
      draw,
      entry: server.entry,
      grid: server.grid ?? browser.grid,
      ind: server.ind ?? browser.ind ?? chartIndicators.DEFAULT,
    };
    storedOn = "server";
    notify();
    // The browser's copy is only dropped once the server holds it.
    for (const move of moves) await put(move);
    clearBrowser();
  } catch {
    if (storedOn === "server") return;
    storedOn = "browser";
  }
}

function ensureLoaded(): Promise<void> {
  loading ??= load();
  return loading;
}

/** Takes the server's latest layout (another device may have changed it), unless an edit is on its way. */
async function refresh(): Promise<void> {
  if (storedOn !== "server" || pending.size > 0) return;
  try {
    const res = await axios.get<{ layout: unknown }>(endpoints.system.layout);
    if (pending.size > 0) return;
    const server = fromServer(res.data.layout);
    state = {
      draw: server.draw,
      entry: server.entry ?? snapshot().entry,
      grid: server.grid ?? snapshot().grid,
      ind: server.ind ?? snapshot().ind,
    };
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

/**
 * Saves one section: to the server shortly after its last edit, or to this
 * browser when there is no server.
 */
function save(section: string, patch: () => LayoutPatch, keepInBrowser: () => void): void {
  if (storedOn !== "server") {
    keepInBrowser();
    return;
  }
  clearTimeout(pending.get(section));
  pending.set(
    section,
    setTimeout(() => {
      pending.delete(section);
      // A failed write keeps the change on screen; the next edit or reload tries again.
      put(patch()).catch(() => undefined);
    }, WRITE_DELAY_MS),
  );
}

function setGrid(grid: StoredGrid): void {
  state = { ...snapshot(), grid };
  notify();
  save("grid", () => ({ grid: snapshot().grid }), () => writeJson(GRID_KEY, grid));
}

function setIndicators(ind: ChartIndicatorsConfig): void {
  state = { ...snapshot(), ind };
  notify();
  save("ind", () => ({ ind: chartIndicators.stored.encode(snapshot().ind) }), () => chartIndicators.save(ind));
}

function setDrawings(coin: string, drawings: CoinDrawings): void {
  state = { ...snapshot(), draw: { ...snapshot().draw, [coin]: drawings } };
  notify();
  save(`draw:${coin}`, () => drawPatch(coin), () => writeJson(DRAW_KEY, snapshot().draw));
}

/** Remembers the entry form's choices (server only; kept for this page while signed out). */
function setEntry(entry: StoredEntry): void {
  state = { ...snapshot(), entry };
  notify();
  save("entry", () => ({ entry: snapshot().entry ?? undefined }), () => undefined);
}

/** The chart workspace store: read with `useSyncExternalStore(subscribe, …)`, change by section. */
const layoutStore = {
  SERVER_SNAPSHOT,
  drawings: { set: setDrawings },
  entry: { set: setEntry },
  ensureLoaded,
  grid: { set: setGrid },
  indicators: { set: setIndicators },
  snapshot,
  subscribe,
} as const;

export default layoutStore;
