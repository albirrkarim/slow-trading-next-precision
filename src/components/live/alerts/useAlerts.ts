"use client";

import axios from "axios";
import { useCallback, useEffect, useState } from "react";

import { endpoints } from "@/components/endpoints";
import type { ManualAlertConfig, ManualAlertRuleStatus } from "@/lib/system/alerts/types";
import { pollWhileVisible } from "../poll-while-visible";

interface AlertsResponse {
  config: ManualAlertConfig;
  status: { lastRunAt?: number; rules: Record<string, ManualAlertRuleStatus> };
  /** Channels an alert is delivered to; empty when Manual Alert is off everywhere. */
  channels?: string[];
}

export interface AlertsApi {
  /** The edited copy; null until loaded (or while signed out). */
  draft: ManualAlertConfig | null;
  /** What the server runs; rule statuses describe this version. */
  saved: ManualAlertConfig | null;
  status: AlertsResponse["status"];
  /** Channels an alert is delivered to; undefined until loaded. */
  channels: string[] | undefined;
  /** True when the draft differs from what is saved. */
  dirty: boolean;
  saving: boolean;
  error: string | null;
  change: (update: (current: ManualAlertConfig) => ManualAlertConfig) => void;
  /** Saves the draft; the server checks every rule once right away. Resolves to whether it was saved. */
  save: () => Promise<boolean>;
  /** Drops unsaved edits. */
  reset: () => void;
}

const EMPTY_STATUS: AlertsResponse["status"] = { rules: {} };
/** Rules are checked once a minute; the panel follows at the same pace. */
const REFRESH_MS = 30_000;

async function read(): Promise<AlertsResponse | undefined> {
  try {
    return (await axios.get<AlertsResponse>(endpoints.system.alerts)).data;
  } catch {
    return undefined;
  }
}

/**
 * The operator's alert indicators and rules with an editable draft, plus
 * each rule's latest check from the server.
 */
export function useAlerts(): AlertsApi {
  const [saved, setSaved] = useState<ManualAlertConfig | null>(null);
  const [draft, setDraft] = useState<ManualAlertConfig | null>(null);
  const [status, setStatus] = useState(EMPTY_STATUS);
  const [channels, setChannels] = useState<string[] | undefined>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = (first: boolean) =>
      read().then((data) => {
        if (!active || !data) return;
        setStatus(data.status);
        setChannels(data.channels);
        // Later polls only refresh the status: the draft is the operator's.
        if (first) {
          setSaved(data.config);
          setDraft(data.config);
        }
      });
    void load(true);
    // A hidden tab does not poll; it catches up when shown again.
    const stop = pollWhileVisible(() => void load(false), REFRESH_MS);
    return () => {
      active = false;
      stop();
    };
  }, []);

  const change = useCallback(
    (update: (current: ManualAlertConfig) => ManualAlertConfig) =>
      setDraft((current) => (current ? update(current) : current)),
    [],
  );

  const save = async () => {
    if (!draft) return false;
    let ok = true;
    setSaving(true);
    setError(null);
    try {
      // The site address travels with the rules so alert links can point back here.
      const res = await axios.put<AlertsResponse>(endpoints.system.alerts, { ...draft, origin: window.location.origin });
      setSaved(res.data.config);
      setDraft(res.data.config);
      setStatus(res.data.status);
      setChannels(res.data.channels);
    } catch (failure) {
      const message = axios.isAxiosError(failure) ? (failure.response?.data as { error?: string })?.error : undefined;
      setError(message ?? "Could not save the alerts.");
      ok = false;
    }
    setSaving(false);
    return ok;
  };

  return {
    change,
    channels,
    dirty: JSON.stringify(draft) !== JSON.stringify(saved),
    draft,
    error,
    reset: () => setDraft(saved),
    save,
    saved,
    saving,
    status,
  };
}
