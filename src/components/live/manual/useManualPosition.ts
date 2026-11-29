"use client";

import axios from "axios";
import { useEffect, useState } from "react";

import { endpoints } from "@/components/endpoints";
import type { RuntimeManualOpenOutcome } from "@/lib/precision/monitoring/manual";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import type { PositionDirection, PositionPlan } from "@/lib/system/trading/types";

/** What the /live entry form sends to the engine. */
export interface ManualPositionDraft {
  account: string;
  symbol: string;
  direction: PositionDirection;
  marginUsdt: number;
  leverage: number;
  plan: PositionPlan;
  /** Close on the next volatility point the coin prints, top or bottom. */
  exitOnNextVPoint: boolean;
  trading: RuntimeAccountTradingConfig;
  notes?: string;
}

interface ManualPositionResponse {
  dryRun: boolean;
  mode: "live" | "sandbox";
  outcome: RuntimeManualOpenOutcome;
}

/** The server's message for a failed request, else a generic one. */
function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const message = (error.response?.data as { error?: string } | undefined)?.error;
    if (message) return message;
  }
  return error instanceof Error ? error.message : "Request failed";
}

/** Sends the draft to the engine; `dryRun` only asks what it would do. */
async function send(draft: ManualPositionDraft, dryRun: boolean): Promise<RuntimeManualOpenOutcome> {
  try {
    const res = await axios.post<ManualPositionResponse>(endpoints.system.manual.position, { ...draft, dryRun });
    return res.data.outcome;
  } catch (error) {
    return { accountSlug: draft.account, blockReason: errorMessage(error), executed: false, symbol: draft.symbol };
  }
}

/** Opens the position for real (sandbox or live, as the engine runs). */
export function openManualPosition(draft: ManualPositionDraft): Promise<RuntimeManualOpenOutcome> {
  return send(draft, false);
}

/**
 * The engine's own answer to "what would this draft do right now": sizing,
 * balance after entry, and why it would be refused. Re-asked 600ms after
 * the draft stops changing; `checking` is true while an answer is pending.
 */
export function useManualDryRun(draft: ManualPositionDraft | null): {
  outcome: RuntimeManualOpenOutcome | null;
  checking: boolean;
} {
  const key = draft ? JSON.stringify(draft) : "";
  const [answer, setAnswer] = useState<{ key: string; outcome: RuntimeManualOpenOutcome } | null>(null);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void send(JSON.parse(key) as ManualPositionDraft, true).then((outcome) => {
        if (!cancelled) setAnswer({ key, outcome });
      });
    }, 600);
    // eslint-disable-next-line consistent-return
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key]);

  return {
    checking: Boolean(key) && answer?.key !== key,
    outcome: answer?.key === key ? answer.outcome : null,
  };
}
