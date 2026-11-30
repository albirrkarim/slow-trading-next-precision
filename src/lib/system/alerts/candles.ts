import type { Kline } from "@/lib/system/types/market";

import type { ManualAlertCandle, ManualAlertCandleTf } from "./types";

/** Candles before the latest whose volume makes the average. */
const AVERAGE_OF = 20;

const TF_MS: Record<ManualAlertCandleTf, number> = {
  "15m": 900_000,
  "1h": 3_600_000,
  "1m": 60_000,
  "4h": 14_400_000,
  "5m": 300_000,
};

/**
 * The latest closed candle among `klines` (closed by `now`): its body as a
 * percent of its open, its volume, and the average volume of the 20 candles
 * before it. Undefined without a closed candle.
 */
function latest(klines: Kline[], now: number): ManualAlertCandle | undefined {
  const closed = klines
    .filter((kline) => Number(kline[6]) <= now)
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const last = closed.at(-1);
  if (!last) return undefined;
  const open = Number(last[1]);
  const close = Number(last[4]);
  const vol = Number(last[5]);
  if (!(open > 0) || !Number.isFinite(close) || !Number.isFinite(vol)) return undefined;
  const before = closed.slice(-1 - AVERAGE_OF, -1).map((kline) => Number(kline[5])).filter(Number.isFinite);
  const avgVol = before.length === AVERAGE_OF ? before.reduce((sum, value) => sum + value, 0) / AVERAGE_OF : undefined;
  return {
    body: ((close - open) / open) * 100,
    t: Number(last[0]),
    vol,
    ...(avgVol && avgVol > 0 ? { avgVol } : {}),
  };
}

/** Open time of the newest candle on `tf` that has closed by `now`, ms. */
function lastClosedOpen(tf: ManualAlertCandleTf, now: number): number {
  const ms = TF_MS[tf];
  return Math.floor(now / ms) * ms - ms;
}

const alertCandles = {
  AVERAGE_OF,
  TF_MS,
  lastClosedOpen,
  latest,
} as const;

export default alertCandles;
