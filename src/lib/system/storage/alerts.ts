import fs from "fs-extra";

import alertRules from "../alerts/rules";
import type { ManualAlertConfig, ManualAlertState } from "../alerts/types";
import { systemLog } from "../logging";
import storageFiles from "./files";
import jsonFile from "./json-file";

// PROD:MANUAL_ALERT_RULES — the operator's alert indicators and rules live in
// their own files, apart from the trading config and the feature store, so
// editing an alert can never change automatic trading.

async function readJson(filePath: string): Promise<unknown> {
  try {
    return (await fs.pathExists(filePath)) ? await fs.readJSON(filePath) : undefined;
  } catch (error) {
    systemLog.error(`[runtimeAlerts] failed to read ${filePath}`, error);
    return undefined;
  }
}

/** The saved alert indicators and rules, normalized; empty when none exist. */
async function loadConfig(): Promise<ManualAlertConfig> {
  return alertRules.normalize(await readJson(storageFiles.prod.alerts));
}

/** Normalizes and saves the alert config; returns what was stored. */
async function saveConfig(config: unknown): Promise<ManualAlertConfig> {
  const next = alertRules.normalize(config);
  await jsonFile.write.atomic(storageFiles.prod.alerts, next);
  return next;
}

/** The runner's memory: indicator running states and per-rule fire state. */
async function loadState(): Promise<ManualAlertState> {
  const raw = await readJson(storageFiles.prod.alertsState);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as ManualAlertState) : {};
}

async function saveState(state: ManualAlertState): Promise<void> {
  await jsonFile.write.atomic(storageFiles.prod.alertsState, state);
}

const runtimeAlerts = {
  config: { load: loadConfig, save: saveConfig },
  state: { load: loadState, save: saveState },
} as const;

export default runtimeAlerts;
