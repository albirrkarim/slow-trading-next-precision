"use client";

import axios from "axios";
import { useCallback, useEffect, useState } from "react";

import { endpoints } from "@/components/endpoints";
import type { PendingEntry } from "@/lib/system/trading/pending-entry";

import type { ManualPositionDraft } from "./useManualPosition";
import { pollWhileVisible } from "../poll-while-visible";

/** The entry form's draft plus what makes it a pending entry. */
export interface PendingEntryDraft extends ManualPositionDraft {
  /** Trigger price. */
  entry: number;
  favorPct: number;
  adversePct: number;
  /** Entry window, ms. */
  from: number;
  to: number;
}

export interface PendingEntriesApi {
  entries: PendingEntry[];
  /** Arms the draft; resolves to an error message, or null when armed. */
  arm: (draft: PendingEntryDraft) => Promise<string | null>;
  /** Cancels a waiting entry; resolves to an error message, or null when cancelled. */
  cancel: (id: string) => Promise<string | null>;
}

/** Armed entries change on the server's every-minute check. */
const REFRESH_MS = 15_000;

function errorMessage(error: unknown): string {
  const message = axios.isAxiosError(error) ? (error.response?.data as { error?: string } | undefined)?.error : undefined;
  return message ?? "The request failed.";
}

async function read(): Promise<PendingEntry[] | undefined> {
  try {
    return (await axios.get<{ entries: PendingEntry[] }>(endpoints.system.manual.pending)).data.entries;
  } catch {
    return undefined;
  }
}

/**
 * The manual positions armed on the server — waiting and recently ended —
 * with arm and cancel. Empty while signed out.
 */
export function usePendingEntries(): PendingEntriesApi {
  const [entries, setEntries] = useState<PendingEntry[]>([]);

  useEffect(() => {
    let active = true;
    const load = () =>
      read().then((next) => {
        if (active && next) setEntries(next);
      });
    void load();
    // A hidden tab does not poll; it catches up when shown again.
    const stop = pollWhileVisible(() => void load(), REFRESH_MS);
    return () => {
      active = false;
      stop();
    };
  }, []);

  const arm = useCallback(async (draft: PendingEntryDraft) => {
    try {
      const res = await axios.post<{ entries: PendingEntry[] }>(endpoints.system.manual.pending, draft);
      setEntries(res.data.entries);
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  }, []);

  const cancel = useCallback(async (id: string) => {
    try {
      const res = await axios.delete<{ entries: PendingEntry[] }>(endpoints.system.manual.pending, { params: { id } });
      setEntries(res.data.entries);
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  }, []);

  return { arm, cancel, entries };
}
