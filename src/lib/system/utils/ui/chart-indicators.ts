/**
 * TradingView-style indicator stack for the trade chart: the V-Points
 * marker layer plus any number of independently configured anchored-VWAP,
 * Supertrend, and EMA instances. A chart preference only, never read by the
 * engine. Stored with compact keys (`encode`/`decode`): on the server in
 * the `ind` section of `prod/layout.json` while signed in, else in this browser.
 */

import indicators, {
  INDICATOR_INTERVALS,
  MAX_INDICATORS,
  type EmaSource,
  type FeatureIndicatorConfig,
  type FeatureIndicatorDefs,
  type FeatureIndicatorInterval,
} from "@/lib/features/indicators";

import type { VwapAnchor } from "./chart-vwap";

export interface VwapIndicatorConfig {
  /** Stable instance id (React key + legend identity). */
  id: string;
  /** Hidden instances keep their settings but draw nothing. */
  visible: boolean;
  anchor: VwapAnchor;
  /** Std-dev multipliers for the band envelope, e.g. [1, 2]. */
  bands: number[];
  /** Line color (hex); bands and fill derive from it. */
  color: string;
  /** Shade between each band pair. */
  fill: boolean;
  /**
   * Session/week/month anchors only: fold runtime-style closed candles of
   * `src` (default 5m) from the anchor start instead of the chart's
   * candles, so line and σ bands match what the feature pipeline measured.
   */
  gate: boolean;
  /** Candle interval folded in gate mode; absent = the runtime's 5m. */
  src?: FeatureIndicatorInterval;
}

/** Supertrend overlay — green line in an uptrend, red in a downtrend. */
export interface SupertrendChartConfig {
  id: string;
  visible: boolean;
  atrLength: number;
  factor: number;
  /**
   * Candle interval to fold (with warm-up history), resampled onto the
   * chart; absent = the chart's own candles.
   */
  src?: FeatureIndicatorInterval;
}

/** EMA overlay — one colored line. */
export interface EmaChartConfig {
  id: string;
  visible: boolean;
  length: number;
  source: EmaSource;
  /** Line color (hex). */
  color: string;
  /**
   * Candle interval to fold (with warm-up history), resampled onto the
   * chart; absent = the chart's own candles.
   */
  src?: FeatureIndicatorInterval;
}

/**
 * Where a live chart's vPoints come from: the engine's stored points, or
 * points detected fresh on the chart's own candles with custom thresholds.
 */
export interface VPointSourceConfig {
  mode: "stored" | "fresh";
  /** Fresh mode: % move from the last pivot that activates a sequence. */
  move: number;
  /** Fresh mode: % retrace from the extreme that confirms a pivot. */
  retrace: number;
  /** Cone of the newest point: colour of its rise side (hex); the default when unset. */
  coneUp?: string;
  /** Cone of the newest point: colour of its drop side (hex); the default when unset. */
  coneDown?: string;
}

/** The cone's colours unless the operator picked others. */
export const CONE_COLORS = { down: "#ef5350", up: "#26a69a" } as const;

export interface ChartIndicatorsConfig {
  /** Draw the volatility-point (V-Points) markers. */
  vPoints: boolean;
  /** Draw trade plans (a position's TP/SL plan, live-chart drawings). */
  plan: boolean;
  /** Show each indicator line's name on the price axis; the lines stay either way. */
  labels: boolean;
  /**
   * Every indicator hidden at once (VWAP, Supertrend, EMA, Volatility Points);
   * each keeps its own visible setting for when they are shown again. Trade
   * plans and drawings are not affected.
   */
  hidden: boolean;
  vPointSource: VPointSourceConfig;
  vwaps: VwapIndicatorConfig[];
  supertrends: SupertrendChartConfig[];
  emas: EmaChartConfig[];
}

const STORAGE_KEY = "precision:trade-chart-indicators:v1";
/** Pre-multi-instance single-VWAP preference — migrated once on load. */
const LEGACY_VWAP_KEY = "precision:trade-chart-vwap:v1";

export const VWAP_ANCHORS: { value: VwapAnchor; label: string; short: string }[] =
  [
    { value: "session", label: "Session", short: "D" },
    { value: "week", label: "Week", short: "W" },
    { value: "month", label: "Month", short: "M" },
    { value: "all", label: "All data", short: "All" },
    { value: "entry", label: "Entry", short: "Entry" },
    { value: "vpoint", label: "V-Points", short: "VP" },
  ];

/** Line colors offered in settings; new instances take the first unused. */
export const VWAP_COLORS = [
  "#2962ff",
  "#ff6d00",
  "#00897b",
  "#aa00ff",
  "#c51162",
  "#795548",
  "#fbc02d",
  "#546e7a",
];

/** Detector env defaults (`VOLATILITY_THRESHOLD` / `VOLATILITY_RETRACE_PERCENT`). */
const DEFAULT_VPOINT_SOURCE: VPointSourceConfig = { mode: "stored", move: 5, retrace: 1 };

const DEFAULT_CONFIG: ChartIndicatorsConfig = {
  vPoints: true,
  plan: true,
  labels: true,
  hidden: false,
  vPointSource: DEFAULT_VPOINT_SOURCE,
  vwaps: [],
  supertrends: [],
  emas: [],
};

const EMA_SOURCES: EmaSource[] = ["close", "hl2", "hlc3"];

const GATE_ANCHORS: VwapAnchor[] = ["session", "week", "month"];

const ANCHOR_VALUES = VWAP_ANCHORS.map((option) => option.value);

/** Short random id — collisions only matter within one chart's stack. */
function newId(): string {
  return Math.random().toString(36).slice(2, 8);
}

/** Keeps finite positive multipliers, deduped and sorted ascending. */
function normalizeBands(bands: unknown): number[] | undefined {
  if (!Array.isArray(bands)) return undefined;
  const clean = bands.filter(
    (x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0,
  );
  return [...new Set(clean)].sort((a, b) => a - b);
}

/** Parses user band input like "1, 1.5 2" into sorted multipliers. */
function parseBands(input: string): number[] {
  return (
    normalizeBands(
      input
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map((token) => Number(token)),
    ) ?? []
  );
}

/** Creates a VWAP instance with the first color not already in use. */
function createVwap(
  existing: VwapIndicatorConfig[],
  patch: Partial<VwapIndicatorConfig> = {},
): VwapIndicatorConfig {
  const used = new Set(existing.map((item) => item.color));
  return {
    id: newId(),
    visible: true,
    anchor: "month",
    bands: [1, 2],
    color:
      VWAP_COLORS.find((color) => !used.has(color)) ??
      VWAP_COLORS[existing.length % VWAP_COLORS.length],
    fill: true,
    gate: false,
    ...patch,
  };
}

/**
 * Candle interval a gate-mode VWAP folds, or undefined when it folds the
 * chart's candles (gate off, or an anchor the runtime has no notion of).
 */
function vwapSource(
  config: Pick<VwapIndicatorConfig, "anchor" | "gate" | "src">,
): FeatureIndicatorInterval | undefined {
  return config.gate && GATE_ANCHORS.includes(config.anchor)
    ? (config.src ?? "5m")
    : undefined;
}

/** True when the instance folds runtime-style source candles. */
function matchesGate(config: Pick<VwapIndicatorConfig, "anchor" | "gate" | "src">) {
  return vwapSource(config) !== undefined;
}

/** Compact legend/axis label, e.g. "VWAP M ±1,2σ" or "VWAP M·5m ±1σ". */
function vwapLabel(
  config: Pick<VwapIndicatorConfig, "anchor" | "bands"> &
    Partial<Pick<VwapIndicatorConfig, "gate" | "src">>,
) {
  const short =
    VWAP_ANCHORS.find((option) => option.value === config.anchor)?.short ??
    config.anchor;
  const source = vwapSource({
    anchor: config.anchor,
    gate: config.gate === true,
    src: config.src,
  });
  const name = `VWAP ${short}${source ? `·${source}` : ""}`;
  return config.bands.length
    ? `${name} ±${config.bands.join(",")}σ`
    : name;
}

/** Decodes one compact stored VWAP entry; undefined when malformed. */
function decodeVwap(raw: any): VwapIndicatorConfig | undefined {
  if (!raw || typeof raw !== "object" || !ANCHOR_VALUES.includes(raw.a)) {
    return undefined;
  }
  return {
    id: typeof raw.i === "string" && raw.i ? raw.i : newId(),
    visible: raw.h !== 1,
    anchor: raw.a,
    bands: normalizeBands(raw.b) ?? [1, 2],
    color:
      typeof raw.c === "string" && /^#[0-9a-f]{6}$/i.test(raw.c)
        ? raw.c
        : VWAP_COLORS[0],
    fill: raw.f !== 0,
    gate: raw.g === 1,
    ...(INDICATOR_INTERVALS.includes(raw.s) ? { src: raw.s } : {}),
  };
}

/** Creates a Supertrend overlay (TradingView defaults 10 × 3). */
function createSupertrend(
  patch: Partial<SupertrendChartConfig> = {},
): SupertrendChartConfig {
  return { id: newId(), visible: true, atrLength: 10, factor: 3, ...patch };
}

/** Legend/axis label, e.g. "ST 10×3" or "ST 10×3·1h". */
function supertrendLabel(config: SupertrendChartConfig): string {
  return `ST ${config.atrLength}×${config.factor}${config.src ? `·${config.src}` : ""}`;
}

/** Decodes one compact stored Supertrend entry; undefined when malformed. */
function decodeSupertrend(raw: any): SupertrendChartConfig | undefined {
  const atrLength = Number(raw?.l);
  const factor = Number(raw?.f);
  if (
    !Number.isInteger(atrLength) || atrLength < 1 || atrLength > 500 ||
    !Number.isFinite(factor) || factor <= 0 || factor > 50
  ) {
    return undefined;
  }
  return {
    id: typeof raw.i === "string" && raw.i ? raw.i : newId(),
    visible: raw.h !== 1,
    atrLength,
    factor,
    ...(INDICATOR_INTERVALS.includes(raw.s) ? { src: raw.s } : {}),
  };
}

/** Creates an EMA overlay with the first line color not already used. */
function createEma(
  existing: ChartIndicatorsConfig,
  patch: Partial<EmaChartConfig> = {},
): EmaChartConfig {
  const used = new Set([
    ...existing.vwaps.map((item) => item.color),
    ...existing.emas.map((item) => item.color),
  ]);
  return {
    id: newId(),
    visible: true,
    length: 50,
    source: "close",
    color:
      VWAP_COLORS.find((color) => !used.has(color)) ??
      VWAP_COLORS[existing.emas.length % VWAP_COLORS.length],
    ...patch,
  };
}

/** Legend/axis label, e.g. "EMA 50" or "EMA 200 hl2·1h". */
function emaLabel(config: EmaChartConfig): string {
  const source = config.source === "close" ? "" : ` ${config.source}`;
  return `EMA ${config.length}${source}${config.src ? `·${config.src}` : ""}`;
}

/** Decodes one compact stored EMA entry; undefined when malformed. */
function decodeEma(raw: any): EmaChartConfig | undefined {
  const length = Number(raw?.l);
  if (!Number.isInteger(length) || length < 1 || length > 500) return undefined;
  return {
    id: typeof raw.i === "string" && raw.i ? raw.i : newId(),
    visible: raw.h !== 1,
    length,
    source: EMA_SOURCES.includes(raw.o) ? raw.o : "close",
    color:
      typeof raw.c === "string" && /^#[0-9a-f]{6}$/i.test(raw.c)
        ? raw.c
        : VWAP_COLORS[0],
    ...(INDICATOR_INTERVALS.includes(raw.s) ? { src: raw.s } : {}),
  };
}

/**
 * True when the chart already draws an instance equivalent to `def`
 * (same type, params, and runtime candle interval) — the stack is
 * remembered across charts, so re-adding would stack duplicates.
 */
function hasDef(config: ChartIndicatorsConfig, def: FeatureIndicatorDefs[string]): boolean {
  switch (def.type) {
    case "vwap":
      return config.vwaps.some(
        (item) => item.anchor === def.anchor && vwapSource(item) === def.interval,
      );
    case "supertrend":
      return config.supertrends.some(
        (item) =>
          item.atrLength === def.atrLength &&
          item.factor === def.factor &&
          item.src === def.interval,
      );
    case "ema":
      return config.emas.some(
        (item) =>
          item.length === def.length &&
          item.source === def.source &&
          item.src === def.interval,
      );
    default:
      return false;
  }
}

/**
 * The chart's visible indicators as fixed-timeframe instances for a
 * server-side list (the alert indicators), skipping ones `existing` already
 * holds with the same params. An instance that follows the chart's candles
 * is pinned to `chartInterval`. `skipped` names what could not be carried
 * over and why.
 */
function toInstances(
  config: ChartIndicatorsConfig,
  chartInterval: string,
  existing: FeatureIndicatorConfig[],
): { added: FeatureIndicatorConfig[]; skipped: string[] } {
  const added: FeatureIndicatorConfig[] = [];
  const skipped: string[] = [];
  const chartSource = INDICATOR_INTERVALS.includes(chartInterval as FeatureIndicatorInterval)
    ? (chartInterval as FeatureIndicatorInterval)
    : undefined;
  const identity = (item: FeatureIndicatorConfig) => `${item.type}:${indicators.config.key(item)}`;
  const taken = new Set(existing.map(identity));

  const push = (label: string, params: Record<string, unknown>, type: FeatureIndicatorConfig["type"]) => {
    if (!params.interval) {
      skipped.push(`${label}: the chart's ${chartInterval} timeframe is not available for alerts`);
      return;
    }
    const all = [...existing, ...added];
    const instance = { ...indicators.config.create(type, all), ...params } as FeatureIndicatorConfig;
    if (taken.has(identity(instance))) {
      skipped.push(`${label}: already in the list`);
    } else if (all.length >= MAX_INDICATORS) {
      skipped.push(`${label}: the list is full (${MAX_INDICATORS})`);
    } else {
      taken.add(identity(instance));
      added.push(instance);
    }
  };

  for (const item of config.vwaps.filter((entry) => entry.visible)) {
    const label = vwapLabel(item);
    if (!GATE_ANCHORS.includes(item.anchor)) {
      skipped.push(`${label}: only session, week and month anchors work for alerts`);
      continue;
    }
    // A chart-candle VWAP is pinned to the chart timeframe, else the runtime's 5m.
    push(label, { anchor: item.anchor, interval: vwapSource(item) ?? chartSource ?? "5m" }, "vwap");
  }
  for (const item of config.supertrends.filter((entry) => entry.visible)) {
    push(supertrendLabel(item), { atrLength: item.atrLength, factor: item.factor, interval: item.src ?? chartSource }, "supertrend");
  }
  for (const item of config.emas.filter((entry) => entry.visible)) {
    push(emaLabel(item), { interval: item.src ?? chartSource, length: item.length, source: item.source }, "ema");
  }
  return { added, skipped };
}

/**
 * Chart instances mirroring captured feature definitions not already on
 * the chart — each folds the same candle interval the runtime did, so the
 * overlay shows what the gates saw.
 */
function fromDefs(
  defs: FeatureIndicatorDefs,
  existing: ChartIndicatorsConfig,
): Pick<ChartIndicatorsConfig, "vwaps" | "supertrends" | "emas"> {
  const vwaps: VwapIndicatorConfig[] = [];
  const supertrends: SupertrendChartConfig[] = [];
  const emas: EmaChartConfig[] = [];
  for (const def of Object.values(defs)) {
    if (hasDef(existing, def)) continue;
    switch (def.type) {
      case "vwap":
        vwaps.push(createVwap([...existing.vwaps, ...vwaps], {
          anchor: def.anchor,
          gate: true,
          src: def.interval,
        }));
        break;
      case "supertrend":
        supertrends.push(createSupertrend({
          atrLength: def.atrLength,
          factor: def.factor,
          src: def.interval,
        }));
        break;
      case "ema":
        emas.push(createEma(
          { ...existing, vwaps: [...existing.vwaps, ...vwaps], emas: [...existing.emas, ...emas] },
          { length: def.length, source: def.source, src: def.interval },
        ));
        break;
      default:
        // A type with no chart overlay yet is simply not drawn.
        break;
    }
  }
  return { vwaps, supertrends, emas };
}

/** Converts the legacy single-VWAP preference into the indicator stack. */
function migrateLegacy(): ChartIndicatorsConfig | undefined {
  const raw = window.localStorage.getItem(LEGACY_VWAP_KEY);
  if (!raw) return undefined;
  const parsed = JSON.parse(raw);
  const vwap = decodeVwap({ a: parsed?.a, b: parsed?.b, c: VWAP_COLORS[0] });
  return {
    vPoints: true,
    plan: true,
    labels: true,
    hidden: false,
    vPointSource: DEFAULT_VPOINT_SOURCE,
    vwaps: parsed?.e === true && vwap ? [vwap] : [],
    supertrends: [],
    emas: [],
  };
}

/**
 * Source candles the visible runtime-faithful instances need for a chart
 * whose first candle opens at `firstMs`: a gate VWAP from its anchor start,
 * a Supertrend from its warm-up start.
 */
function sourceRequests(
  config: ChartIndicatorsConfig,
  firstMs: number,
): { interval: FeatureIndicatorInterval; startTime: number }[] {
  const requests: { interval: FeatureIndicatorInterval; startTime: number }[] = [];
  for (const item of config.vwaps) {
    const source = vwapSource(item);
    if (!item.visible || !source || item.anchor === "all" || item.anchor === "entry" || item.anchor === "vpoint") {
      continue;
    }
    requests.push({ interval: source, startTime: indicators.math.vwap.anchorStartMs(firstMs, item.anchor) });
  }
  for (const item of config.emas) {
    if (!item.visible || !item.src) continue;
    requests.push({
      interval: item.src,
      startTime: indicators.registry.definitions.ema.state.warmupStartMs(
        { id: item.id, type: "ema", interval: item.src, length: item.length, source: item.source },
        firstMs,
      ),
    });
  }
  for (const item of config.supertrends) {
    if (!item.visible || !item.src) continue;
    requests.push({
      interval: item.src,
      startTime: indicators.registry.definitions.supertrend.state.warmupStartMs(
        { id: item.id, type: "supertrend", interval: item.src, atrLength: item.atrLength, factor: item.factor },
        firstMs,
      ),
    });
  }
  return requests;
}

/** Positive finite percent, else `fallback`. */
function positivePct(value: unknown, fallback: number): number {
  const pct = Number(value);
  return Number.isFinite(pct) && pct > 0 && pct <= 100 ? pct : fallback;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Decodes the compact stored vPoint source; defaults on absent/malformed. */
function decodeVPointSource(raw: any): VPointSourceConfig {
  return {
    mode: raw?.f === 1 ? "fresh" : "stored",
    move: positivePct(raw?.m, DEFAULT_VPOINT_SOURCE.move),
    retrace: positivePct(raw?.r, DEFAULT_VPOINT_SOURCE.retrace),
    ...(HEX_COLOR.test(raw?.cu) ? { coneUp: raw.cu } : {}),
    ...(HEX_COLOR.test(raw?.cd) ? { coneDown: raw.cd } : {}),
  };
}

/** Legend tag, e.g. "stored" or "fresh 5% · 1%". */
function vPointSourceLabel(source: VPointSourceConfig): string {
  return source.mode === "fresh" ? `fresh ${source.move}% · ${source.retrace}%` : "stored";
}

/**
 * The indicator stack from its compact stored form; anything missing or
 * malformed falls back to defaults, so a bad blob never breaks the chart.
 */
function decode(raw: unknown): ChartIndicatorsConfig {
  const parsed = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as any) : undefined;
  if (!parsed) return DEFAULT_CONFIG;
  return {
    vPoints: parsed?.v !== 0,
    plan: parsed?.pl !== 0,
    labels: parsed?.lb !== 0,
    hidden: parsed?.hd === 1,
    vPointSource: decodeVPointSource(parsed?.p),
    vwaps: Array.isArray(parsed?.w)
      ? parsed.w
          .map(decodeVwap)
          .filter((item: VwapIndicatorConfig | undefined) => item)
      : [],
    supertrends: Array.isArray(parsed?.t)
      ? parsed.t
          .map(decodeSupertrend)
          .filter((item: SupertrendChartConfig | undefined) => item)
      : [],
    emas: Array.isArray(parsed?.m)
      ? parsed.m
          .map(decodeEma)
          .filter((item: EmaChartConfig | undefined) => item)
      : [],
  };
}

/** True when `raw` looks like a stored indicator stack (an object, not a list). */
function isStored(raw: unknown): boolean {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

/**
 * Reads the stack this browser kept; falls back to the legacy VWAP
 * preference, then defaults. Undefined when the browser kept nothing.
 */
function loadBrowser(): ChartIndicatorsConfig | undefined {
  try {
    if (typeof window === "undefined") return undefined;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return migrateLegacy();
    return decode(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

/** The browser's stack, or defaults. */
function load(): ChartIndicatorsConfig {
  return loadBrowser() ?? DEFAULT_CONFIG;
}

/** The indicator stack in its compact stored form (short keys, defaults left out). */
function encode(config: ChartIndicatorsConfig) {
  return {
    v: config.vPoints ? 1 : 0,
    ...(config.plan ? {} : { pl: 0 }),
    ...(config.labels ? {} : { lb: 0 }),
    ...(config.hidden ? { hd: 1 } : {}),
    p: {
      ...(config.vPointSource.mode === "fresh" ? { f: 1 } : {}),
      m: config.vPointSource.move,
      r: config.vPointSource.retrace,
      ...(config.vPointSource.coneUp ? { cu: config.vPointSource.coneUp } : {}),
      ...(config.vPointSource.coneDown ? { cd: config.vPointSource.coneDown } : {}),
    },
    w: config.vwaps.map((item) => ({
      i: item.id,
      ...(item.visible ? {} : { h: 1 }),
      a: item.anchor,
      b: item.bands,
      c: item.color,
      ...(item.fill ? {} : { f: 0 }),
      ...(item.gate ? { g: 1 } : {}),
      ...(item.src ? { s: item.src } : {}),
    })),
    t: config.supertrends.map((item) => ({
      i: item.id,
      ...(item.visible ? {} : { h: 1 }),
      l: item.atrLength,
      f: item.factor,
      ...(item.src ? { s: item.src } : {}),
    })),
    m: config.emas.map((item) => ({
      i: item.id,
      ...(item.visible ? {} : { h: 1 }),
      l: item.length,
      ...(item.source === "close" ? {} : { o: item.source }),
      c: item.color,
      ...(item.src ? { s: item.src } : {}),
    })),
  };
}

/** Keeps the stack in this browser (signed out, or until it moves to the server). */
function save(config: ChartIndicatorsConfig) {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(encode(config)));
  } catch {
    // localStorage unavailable — config simply won't persist.
  }
}

/** Forgets the browser's copy once the server holds it. */
function clearBrowser() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_VWAP_KEY);
  } catch {
    // Nothing to clear.
  }
}

const chartIndicators = {
  DEFAULT: DEFAULT_CONFIG,
  ema: {
    create: createEma,
    label: emaLabel,
    sources: EMA_SOURCES,
  },
  fromDefs,
  hasDef,
  load,
  stored: {
    clearBrowser,
    decode,
    encode,
    isStored,
    loadBrowser,
  },
  sourceRequests,
  toInstances,
  vPointSource: {
    DEFAULT: DEFAULT_VPOINT_SOURCE,
    label: vPointSourceLabel,
  },
  save,
  supertrend: {
    create: createSupertrend,
    label: supertrendLabel,
  },
  vwap: {
    create: createVwap,
    label: vwapLabel,
    matchesGate,
    parseBands,
    source: vwapSource,
  },
};

export default chartIndicators;
