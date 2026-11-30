import fs from "fs-extra";

import { systemLog } from "../logging";
import chartIndicators, { type ChartIndicatorsConfig } from "../utils/ui/chart-indicators";
import storageFiles from "./files";
import jsonFile from "./json-file";

// PROD:CHART_INDICATORS_STORAGE — the operator's chart indicator list, kept
// on the server so every browser, device and synced instance shows the same.

/** The stored indicator list, or null when none was saved yet. */
async function load(): Promise<ChartIndicatorsConfig | null> {
  try {
    const file = storageFiles.prod.chartIndicators;
    if (!(await fs.pathExists(file))) return null;
    const raw: unknown = await fs.readJSON(file);
    return chartIndicators.stored.isStored(raw) ? chartIndicators.stored.decode(raw) : null;
  } catch (error) {
    systemLog.error("[runtimeChartIndicators] failed to read", error);
    return null;
  }
}

/** Replaces the stored list with `raw` (compact form), cleaned of anything malformed; returns what is stored. */
async function save(raw: unknown): Promise<ChartIndicatorsConfig> {
  const next = chartIndicators.stored.decode(raw);
  await jsonFile.update.atomic(storageFiles.prod.chartIndicators, () => chartIndicators.stored.encode(next));
  return next;
}

const runtimeChartIndicators = { load, save } as const;

export default runtimeChartIndicators;
