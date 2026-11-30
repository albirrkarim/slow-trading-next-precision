import fs from "fs-extra";
import os from "os";
import path from "path";

import type { TradingMode } from "@/lib/exchange";
import type { ExchangeType, IntervalKlines, Kline } from "@/lib/exchange/types";

import jsonFile from "../storage/json-file";
import type { MarketType } from "../types";
import klineUtils from "./klines";

// PROD:KLINE_CACHE — closed candles never change, so the charts' candle
// requests are answered from files under `storage/cache/klines/` and only
// the candles not seen yet are downloaded from the exchange. Every chart,
// tab and indicator of the same coin and timeframe shares one copy. Candles
// are never held in memory: only a small index per series is (its covered
// window and size).
//
// Layout: `<root>/<exchange>/<market>/<symbol>/<interval>/` with `meta.json`
// (`{ from, lastOpen, n }`) and one compact file per 1,000 candles,
// `<chunk>.json`, where chunk = floor(openTime / (interval × 1,000)).

/** Candles per file. */
const CHUNK = 1_000;
/**
 * Candles cached per coin and timeframe (about two years of 5m candles).
 * History older than that is still served, downloaded each time without
 * being cached: nothing already cached is ever dropped to make room for it.
 */
const MAX_CANDLES = 200_000;
/** Coin/timeframe series kept; the least recently used is dropped beyond it. */
const MAX_SERIES = 80;
/** Candles kept in total (roughly 60 MB on disk); least recently used series are dropped beyond it. */
const MAX_TOTAL_CANDLES = 300_000;
/** A check for a newer candle that came back without it is not repeated within this long. */
const TAIL_RETRY_MS = 15_000;

interface RangeRequest {
  exchangeType: ExchangeType;
  interval: IntervalKlines;
  marketType?: MarketType;
  startTime: number;
  endTime: number;
  symbol: string;
  tradingMode?: TradingMode;
}

type Download = (request: RangeRequest & { closedOnly: true }) => Promise<Kline[]>;

/** What is known about one cached series; the candles themselves stay on disk. */
interface Meta {
  /** Earliest start already asked of the exchange, ms. */
  from: number;
  /** Open time of the newest cached candle (`from - interval` while empty). */
  lastOpen: number;
  /** Candles on disk. */
  n: number;
  /** Not stored: when the exchange last came back short of the newest closed candle; 0 when it did not. */
  tailCheckedAt: number;
  /** Not stored: last use in this process, for dropping the least recently used. */
  usedAt: number;
}

const metas = new Map<string, Meta>();
/** Requests for one series run one after another, so two never download the same candles. */
const queues = new Map<string, Promise<unknown>>();
let scanned: Promise<void> | null = null;

/**
 * The cache folder: `storage/cache/klines` beside `storage/persistent` — on
 * Railway that is the volume, so it survives a redeploy. It is outside the
 * instance's storage root, so the storage push and clone never carry it.
 */
function root(): string {
  if (process.env.VITEST) return path.join(os.tmpdir(), `next-vitest-${process.pid}-klines`);
  if (process.env.RAILWAY_ENVIRONMENT) return "/storage/cache/klines";
  const cwd = /*turbopackIgnore: true*/ process.cwd();
  const project =
    path.basename(cwd) === "standalone" && path.basename(path.dirname(cwd)) === ".next" ? path.resolve(cwd, "../..") : cwd;
  return path.resolve(project, "storage/cache/klines");
}

/** Timeframes on the exchange's fixed UTC grid; weeks and months are not cached. */
function cacheable(request: RangeRequest): boolean {
  const safe = (value: string) => /^[\w-]{1,40}$/.test(value);
  return /^\d+(m|h|d)$/.test(request.interval) && safe(request.exchangeType) && safe(request.symbol);
}

function keyOf(request: RangeRequest): string {
  return [request.exchangeType, request.marketType ?? request.tradingMode ?? "any", request.symbol, request.interval].join("/");
}

function dirOf(key: string): string {
  return path.join(/*turbopackIgnore: true*/ root(), key);
}

function chunkOf(openTime: number, intervalMs: number): number {
  return Math.floor(openTime / (intervalMs * CHUNK));
}

async function readChunk(dir: string, chunk: number): Promise<Kline[]> {
  try {
    const raw: unknown = await fs.readJSON(path.join(dir, `${chunk}.json`));
    return Array.isArray(raw) ? (raw as Kline[]) : [];
  } catch {
    return [];
  }
}

/** Cached candles with an open time in `[fromOpen, toOpen]`, oldest first. */
async function readCandles(dir: string, intervalMs: number, fromOpen: number, toOpen: number): Promise<Kline[]> {
  const out: Kline[] = [];
  for (let chunk = chunkOf(fromOpen, intervalMs); chunk <= chunkOf(toOpen, intervalMs); chunk += 1) {
    for (const kline of await readChunk(dir, chunk)) {
      if (kline[0] >= fromOpen && kline[0] <= toOpen) out.push(kline);
    }
  }
  return out;
}

/** Adds candles to their files (replacing any with the same open time); returns how many were new. */
async function writeCandles(dir: string, intervalMs: number, klines: Kline[]): Promise<number> {
  const byChunk = new Map<number, Kline[]>();
  for (const kline of klines) {
    const chunk = chunkOf(kline[0], intervalMs);
    byChunk.set(chunk, [...(byChunk.get(chunk) ?? []), kline]);
  }
  let added = 0;
  for (const [chunk, fresh] of byChunk) {
    const merged = new Map((await readChunk(dir, chunk)).map((kline) => [kline[0], kline]));
    const before = merged.size;
    for (const kline of fresh) merged.set(kline[0], kline);
    added += merged.size - before;
    await jsonFile.write.atomic(
      path.join(dir, `${chunk}.json`),
      [...merged.values()].sort((a, b) => a[0] - b[0]),
    );
  }
  return added;
}

async function saveMeta(key: string, meta: Meta): Promise<void> {
  await jsonFile.write.atomic(path.join(dirOf(key), "meta.json"), { from: meta.from, lastOpen: meta.lastOpen, n: meta.n });
}

/** Reads every series' index once per process, so limits count what earlier runs left on disk. */
function scan(): Promise<void> {
  scanned ??= (async () => {
    const base = root();
    const walk = async (dir: string, depth: number): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const child = path.join(dir, entry.name);
        if (depth < 3) {
          await walk(child, depth + 1);
          continue;
        }
        try {
          const raw = await fs.readJSON(path.join(child, "meta.json"));
          const key = path.relative(base, child).split(path.sep).join("/");
          if (Number.isFinite(raw?.from) && Number.isFinite(raw?.lastOpen) && !metas.has(key)) {
            metas.set(key, { from: raw.from, lastOpen: raw.lastOpen, n: Number(raw.n) || 0, tailCheckedAt: 0, usedAt: 0 });
          }
        } catch {
          // A folder without a readable index is not a cached series.
        }
      }
    };
    await walk(base, 0);
  })();
  return scanned;
}

/** Marks the series used and drops the least recently used others while the cache is over its limits. */
async function touch(key: string, meta: Meta): Promise<void> {
  meta.usedAt = Date.now();
  let total = 0;
  for (const value of metas.values()) total += value.n;
  while (metas.size > 1 && (metas.size > MAX_SERIES || total > MAX_TOTAL_CANDLES)) {
    let oldest: string | undefined;
    for (const [candidate, value] of metas) {
      if (candidate !== key && (!oldest || value.usedAt < metas.get(oldest)!.usedAt)) oldest = candidate;
    }
    if (!oldest) break;
    total -= metas.get(oldest)!.n;
    metas.delete(oldest);
    await fs.remove(dirOf(oldest)).catch(() => undefined);
  }
}

/**
 * Closed candles fully inside `[startTime, endTime]`, like
 * `klineUtils.downloadRange`, served from the disk cache where already seen.
 * Only the part before or after what is cached is downloaded. A window far
 * newer than the cached one replaces it; one far older, or a weekly/monthly
 * timeframe, is downloaded without being cached.
 */
async function closedRange(request: RangeRequest, download: Download = klineUtils.downloadRange): Promise<Kline[]> {
  const direct = () => download({ ...request, closedOnly: true });
  if (!cacheable(request)) return direct();
  const intervalMs = klineUtils.intervalToMs(request.interval);
  const key = keyOf(request);
  const dir = dirOf(key);

  const run = async (): Promise<Kline[]> => {
    await scan();
    const now = Date.now();
    // Open time of the newest candle that has closed by the window's end (and by now).
    const wantedLastOpen = Math.floor((Math.min(request.endTime, now) + 1) / intervalMs) * intervalMs - intervalMs;
    let meta = metas.get(key);
    // The covered window starts on a candle's open, so the part before it ends
    // exactly one candle earlier and no candle falls between the two.
    if (meta) meta.from = Math.ceil(meta.from / intervalMs) * intervalMs;
    // A window far older than the cached one is downloaded without touching the cache.
    if (meta && wantedLastOpen < meta.from - intervalMs) return direct();
    // No cache yet, or a window far newer than the cached one: the newer window becomes the cache.
    if (!meta || request.startTime > meta.lastOpen + intervalMs) {
      const klines = await direct();
      await fs.remove(dir);
      meta = {
        from: Math.ceil(request.startTime / intervalMs) * intervalMs,
        lastOpen: klines.at(-1)?.[0] ?? request.startTime - intervalMs,
        n: await writeCandles(dir, intervalMs, klines),
        // Only a download that came back short of the newest candle is held off.
        tailCheckedAt: (klines.at(-1)?.[0] ?? -1) >= wantedLastOpen ? 0 : now,
        usedAt: now,
      };
      await saveMeta(key, meta);
      metas.set(key, meta);
      await touch(key, meta);
      return klines;
    }

    let changed = false;
    /** Older candles served without being cached, once the series is at its limit. */
    let uncached: Kline[] = [];
    if (request.startTime < meta.from) {
      const older = await download({ ...request, closedOnly: true, endTime: meta.from - 1 });
      if (meta.n + older.length <= MAX_CANDLES) {
        meta.n += await writeCandles(dir, intervalMs, older);
        meta.from = Math.ceil(request.startTime / intervalMs) * intervalMs;
        changed = true;
      } else {
        uncached = older;
      }
    }
    if (wantedLastOpen > meta.lastOpen && now - meta.tailCheckedAt >= TAIL_RETRY_MS) {
      const lastOpen = meta.lastOpen;
      const newer = (await download({ ...request, closedOnly: true, startTime: lastOpen + intervalMs })).filter(
        (kline) => kline[0] > lastOpen,
      );
      if (newer.length > 0) {
        meta.n += await writeCandles(dir, intervalMs, newer);
        meta.lastOpen = newer.at(-1)![0];
        changed = true;
      }
      meta.tailCheckedAt = meta.lastOpen >= wantedLastOpen ? 0 : now;
    }
    // The index is written after the candles: it never claims more than the files hold.
    if (changed) await saveMeta(key, meta);
    await touch(key, meta);
    const firstOpen = Math.max(meta.from, Math.ceil(request.startTime / intervalMs) * intervalMs);
    const cached = await readCandles(dir, intervalMs, firstOpen, meta.lastOpen);
    return [...uncached, ...cached].filter((kline) => kline[0] >= request.startTime && kline[6] <= request.endTime);
  };

  const next = (queues.get(key) ?? Promise.resolve()).then(run, run);
  const tail = next.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return next;
}

const klineCache = {
  /** Deletes every cached candle file and forgets the index. */
  clear: async () => {
    metas.clear();
    queues.clear();
    scanned = null;
    await fs.remove(root());
  },
  closedRange,
  root,
} as const;

export default klineCache;
