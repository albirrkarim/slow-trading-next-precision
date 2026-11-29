import fs from "fs-extra";

import { systemLog } from "../logging";
import pendingEntry, { type PendingEntry } from "../trading/pending-entry";
import storageFiles from "./files";
import jsonFile from "./json-file";

// PROD:PENDING_ENTRY — armed entries live in their own file so they survive
// restarts and a closed browser.

function parse(raw: unknown): PendingEntry[] {
  return Array.isArray(raw)
    ? (raw as PendingEntry[]).filter((entry) => entry && typeof entry.id === "string")
    : [];
}

/** Every waiting entry and the recently ended ones. */
async function load(): Promise<PendingEntry[]> {
  try {
    const file = storageFiles.prod.pendingEntries;
    return (await fs.pathExists(file)) ? parse(await fs.readJSON(file)) : [];
  } catch (error) {
    systemLog.error("[runtimePendingEntries] failed to read", error);
    return [];
  }
}

/**
 * Atomically reads, changes and saves the list; old ended entries are
 * pruned on every write. Returns the saved list.
 */
async function update(
  change: (entries: PendingEntry[]) => PendingEntry[],
): Promise<PendingEntry[]> {
  return jsonFile.update.atomic(storageFiles.prod.pendingEntries, (current) =>
    pendingEntry.prune(change(parse(current))),
  );
}

const runtimePendingEntries = { load, update } as const;

export default runtimePendingEntries;
