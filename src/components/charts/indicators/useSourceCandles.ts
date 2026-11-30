"use client";

import axios from "axios";
import { useEffect, useMemo, useRef, useState } from "react";

import { endpoints } from "@/components/endpoints";
import { INDICATOR_INTERVAL_MS, type FeatureIndicatorInterval } from "@/lib/features/indicators";
import { systemLog } from "@/lib/system/logging";
import type { VwapCandle } from "@/lib/system/utils/ui/chart-vwap";

/** One indicator's need: closed `interval` candles from `startTime`. */
export interface SourceCandleRequest {
  interval: FeatureIndicatorInterval;
  startTime: number;
}

export type SourceCandles = Partial<Record<FeatureIndicatorInterval, VwapCandle[]>>;

/** How long a failed or incomplete read waits before it may be asked again. */
const RETRY_HOLD_MS = 30_000;

/** Candles loaded for one interval, and the window they were asked for. */
interface Loaded {
  candles: VwapCandle[];
  /** Start they were asked from, ms. */
  from: number;
  /** End they were asked up to, ms. */
  until: number;
}

/**
 * Fetches the closed candles runtime-faithful indicator overlays fold —
 * per interval, from the earliest start any overlay of that interval needs
 * (anchor start or warm-up) through `endTime`. The history is loaded once
 * and then only extended:
 *
 * - when `endTime` moves on (a live chart), the candles of that interval
 *   that closed since are appended, and nothing is fetched until one has;
 * - when the start moves back (the chart loaded older candles), only the
 *   part before what is loaded is fetched and put in front.
 *
 * An interval is absent from the result while its first load is running or
 * after it failed.
 */
export function useSourceCandles({
  requests,
  symbol,
  exchange,
  marketType,
  endTime,
}: {
  requests: SourceCandleRequest[];
  symbol: string;
  exchange: string;
  marketType?: "SPOT" | "FUTURES";
  /** Last chart candle close (ms). */
  endTime?: number;
}): { candles: SourceCandles; loading: boolean } {
  // Callers rebuild `requests` every render — plan on its content so the
  // fetch effect only reruns when the needed candles actually change.
  const requestKey = JSON.stringify(requests);
  const plan = useMemo(() => {
    const starts = new Map<FeatureIndicatorInterval, number>();
    for (const request of JSON.parse(requestKey) as SourceCandleRequest[]) {
      const current = starts.get(request.interval);
      if (current === undefined || request.startTime < current) {
        starts.set(request.interval, request.startTime);
      }
    }
    return [...starts].map(([interval, startTime]) => ({
      interval,
      startTime,
      key: `${exchange}:${marketType}:${symbol}:${interval}`,
    }));
  }, [exchange, marketType, requestKey, symbol]);

  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  /** Bumped when a request finishes, so a second need of the same interval is looked at. */
  const [settled, setSettled] = useState(0);
  const loadedRef = useRef(loaded);
  const planRef = useRef(plan);
  const inFlight = useRef(new Set<string>());
  /** After a failed or incomplete read, the time (ms) before which that interval is not asked again. */
  const holdUntil = useRef(new Map<string, number>());
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    loadedRef.current = loaded;
    planRef.current = plan;
  }, [loaded, plan]);
  // Requests are only cancelled when the chart goes away, not on every new candle.
  useEffect(() => {
    const current = new AbortController();
    controller.current = current;
    return () => current.abort();
  }, []);

  useEffect(() => {
    if (endTime === undefined) return;
    for (const item of plan) {
      if (item.startTime >= endTime || inFlight.current.has(item.key)) continue;
      if (Date.now() < (holdUntil.current.get(item.key) ?? 0)) continue;
      const have = loadedRef.current[item.key];
      const intervalMs = INDICATOR_INTERVAL_MS[item.interval];
      // What to fetch: everything the first time, else the part before or after what is loaded.
      let window: { startTime: number; endTime: number; side: "all" | "older" | "newer" } | undefined;
      if (!have) {
        window = { endTime, side: "all", startTime: item.startTime };
      } else if (item.startTime < have.from) {
        const firstTime = have.candles[0]?.time;
        window = { endTime: (firstTime === undefined ? have.from : firstTime * 1000) - 1, side: "older", startTime: item.startTime };
      } else if (Math.floor(endTime / intervalMs) > Math.floor(have.until / intervalMs)) {
        // A candle of this interval has closed since the last read.
        const lastTime = have.candles.at(-1)?.time;
        window = { endTime, side: "newer", startTime: lastTime === undefined ? have.from : lastTime * 1000 + intervalMs };
      }
      if (!window || window.startTime >= window.endTime) continue;
      const { side } = window;
      const asked = { from: item.startTime, until: endTime };
      inFlight.current.add(item.key);
      axios
        .get<{ klines: any[] }>(endpoints.market.klines, {
          params: {
            symbol,
            interval: item.interval,
            exchange: exchange || "okx",
            marketType: marketType || "FUTURES",
            startTime: Math.round(window.startTime),
            endTime: Math.round(window.endTime),
            volatility: false,
          },
          signal: controller.current?.signal,
        })
        .then((res) => {
          const fetched: VwapCandle[] = (res.data.klines ?? []).map((k: any[]) => ({
            time: k[0] / 1000,
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5]),
          }));
          // The newest closed candle can lag at the exchange for a moment: without
          // it the read is not counted, and the next chart candle asks again.
          const newestOpen = Math.floor(asked.until / intervalMs) * intervalMs - intervalMs;
          const complete = side === "older" || (fetched.at(-1)?.time ?? -Infinity) * 1000 >= newestOpen;
          if (!complete) holdUntil.current.set(item.key, Date.now() + RETRY_HOLD_MS);
          setLoaded((prev) => {
            const before = prev[item.key];
            const next: Record<string, Loaded> = {};
            // Intervals no overlay needs any more are dropped.
            for (const { key } of planRef.current) if (prev[key]) next[key] = prev[key];
            if (!before || side === "all") {
              next[item.key] = { candles: fetched, from: asked.from, until: complete ? asked.until : newestOpen };
            } else if (side === "older") {
              const first = before.candles[0]?.time ?? Infinity;
              next[item.key] = { ...before, candles: [...fetched.filter((candle) => candle.time < first), ...before.candles], from: asked.from };
            } else {
              const last = before.candles.at(-1)?.time ?? -Infinity;
              next[item.key] = {
                ...before,
                candles: [...before.candles, ...fetched.filter((candle) => candle.time > last)],
                until: complete ? asked.until : before.until,
              };
            }
            return next;
          });
        })
        .catch((error) => {
          if (axios.isCancel(error)) return;
          holdUntil.current.set(item.key, Date.now() + RETRY_HOLD_MS);
          systemLog.error("Failed to fetch indicator source klines", error);
        })
        .finally(() => {
          inFlight.current.delete(item.key);
          setSettled((count) => count + 1);
        });
    }
  }, [endTime, exchange, marketType, plan, settled, symbol]);

  return useMemo(() => {
    const candles: SourceCandles = {};
    for (const item of plan) {
      if (loaded[item.key]) candles[item.interval] = loaded[item.key].candles;
    }
    return { candles, loading: plan.some((item) => !loaded[item.key]) };
  }, [loaded, plan]);
}
