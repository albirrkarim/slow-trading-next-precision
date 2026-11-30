"use client";

import axios from "axios";
import { useEffect, useState } from "react";

import { endpoints } from "@/components/endpoints";
import type { LeverageTier } from "@/lib/system/trading/leverage-limit";

/** The coin's leverage limits, or why they could not be read. */
export interface LeverageLimitState {
  tiers: LeverageTier[];
  /** Why there are no tiers, when the server said; undefined while loading. */
  error?: string;
}

/** Tiers already read this page, per coin: the form opens often for the same coins. */
const loaded = new Map<string, LeverageTier[]>();

const NONE: LeverageLimitState = { tiers: [] };

/** The server's message for a failed request, else a generic one. */
function requestError(error: unknown): string {
  const message = axios.isAxiosError(error) ? (error.response?.data as { error?: string } | undefined)?.error : undefined;
  return `Binance leverage limit unavailable: ${message ?? (error instanceof Error ? error.message : "the request failed")}.`;
}

/**
 * PROD:MANUAL_LEVERAGE_LIMIT — the coin's leverage tiers on Binance futures,
 * or why they could not be read. Nothing for spot. A failure is not kept, so
 * the next time the form opens it asks again.
 */
export function useLeverageLimit(symbol: string, account: string, futures: boolean): LeverageLimitState {
  const [fetched, setFetched] = useState<(LeverageLimitState & { symbol: string }) | null>(null);
  useEffect(() => {
    if (!futures || loaded.has(symbol)) return undefined;
    let active = true;
    axios
      .get<{ tiers: LeverageTier[]; error?: string }>(endpoints.system.manual.leverage, { params: { account, symbol } })
      .then((res) => {
        const tiers = Array.isArray(res.data.tiers) ? res.data.tiers : [];
        if (tiers.length > 0) loaded.set(symbol, tiers);
        const error = tiers.length > 0 ? undefined : (res.data.error ?? "Binance leverage limit unavailable.");
        if (active) setFetched({ error, symbol, tiers });
      })
      .catch((error) => {
        if (active) setFetched({ error: requestError(error), symbol, tiers: [] });
      });
    return () => {
      active = false;
    };
  }, [account, futures, symbol]);
  if (!futures) return NONE;
  const known = loaded.get(symbol);
  if (known) return { tiers: known };
  return fetched?.symbol === symbol ? fetched : NONE;
}
