"use client";

import axios from "axios";
import { useCallback, useEffect, useMemo, useState } from "react";

import { endpoints } from "@/components/endpoints";
import type { RuntimeDashboardState } from "@/lib/system/dashboard";
import { pollWhileVisible } from "./poll-while-visible";

/** Engine's built-in move threshold when the dashboard config is unavailable. */
const DEFAULT_MOVE_PCT = 5;
/** Common coins suggested when signed out. */
const FALLBACK_COINS = ["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "SUI", "HBAR", "XLM", "AVAX", "LINK"];
/** Open positions and balances only change on engine passes; 15s keeps /live current. */
const REFRESH_MS = 15_000;

/** Normalizes typed input (`sol`, `SOLUSDT`, `sol_usdt`) to a base symbol. */
export function normalizeCoin(value: string): string {
  return value.trim().toUpperCase().replace(/_?USDT$/, "");
}

export interface LiveDashboard {
  /** Null while loading or signed out — /live then stays a plain chart. */
  state: RuntimeDashboardState | null;
  /** Coin suggestions: the configured Symbols, else common coins. */
  coins: string[];
  /** Engine's effective vPoint move threshold, percent. */
  movePct: number;
  refresh: () => Promise<void>;
}

/** The dashboard state without closed-trade history; undefined when signed out or unreachable. */
async function readState(): Promise<RuntimeDashboardState | undefined> {
  try {
    const res = await axios.get<RuntimeDashboardState>(endpoints.system.state, { params: { history: 0 } });
    return res.data;
  } catch {
    return undefined;
  }
}

/**
 * Dashboard state for `/live`: config, accounts, balances and open positions
 * (no closed-trade history), refreshed every 15 seconds while signed in.
 */
export function useLiveDashboard(): LiveDashboard {
  const [state, setState] = useState<RuntimeDashboardState | null>(null);

  const refresh = useCallback(async () => {
    const next = await readState();
    if (next) setState(next);
  }, []);

  useEffect(() => {
    let active = true;
    const load = () =>
      readState().then((next) => {
        if (active && next) setState(next);
      });
    void load();
    // A hidden tab does not poll; it catches up when shown again.
    const stop = pollWhileVisible(() => void load(), REFRESH_MS);
    return () => {
      active = false;
      stop();
    };
  }, []);

  return useMemo(() => {
    const symbols = state?.config?.symbols ?? [];
    const movePct = Number(state?.globalConfig?.volatilityThresholdPct);
    return {
      coins: symbols.length > 0 ? [...new Set(["BTC", ...symbols.map(normalizeCoin)])] : FALLBACK_COINS,
      movePct: Number.isFinite(movePct) && movePct > 0 ? movePct : DEFAULT_MOVE_PCT,
      refresh,
      state,
    };
  }, [refresh, state]);
}
