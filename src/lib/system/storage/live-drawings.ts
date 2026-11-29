import fs from "fs-extra";

import { systemLog } from "../logging";
import liveDrawings, { type CoinDrawings, type LiveDrawings } from "../utils/ui/live-drawings";
import storageFiles from "./files";
import jsonFile from "./json-file";

// PROD:LIVE_DRAWINGS — the operator's /live drawings, kept on the server so
// every browser and device shows the same ones.

/** Every coin's drawings. */
async function load(): Promise<LiveDrawings> {
  try {
    const file = storageFiles.prod.liveDrawings;
    return (await fs.pathExists(file)) ? liveDrawings.normalize(await fs.readJSON(file)) : {};
  } catch (error) {
    systemLog.error("[runtimeLiveDrawings] failed to read", error);
    return {};
  }
}

/**
 * Replaces one coin's drawings; a coin left without any is removed.
 * Returns what is stored for the coin afterwards.
 */
async function saveCoin(coin: string, drawings: CoinDrawings): Promise<CoinDrawings> {
  const key = liveDrawings.coinOf(coin);
  const next = liveDrawings.normalizeCoin(drawings);
  await jsonFile.update.atomic(storageFiles.prod.liveDrawings, (current) => {
    const all = liveDrawings.normalize(current);
    if (liveDrawings.isEmpty(next)) delete all[key];
    else all[key] = next;
    return all;
  });
  return next;
}

const runtimeLiveDrawings = { load, saveCoin } as const;

export default runtimeLiveDrawings;
