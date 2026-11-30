import fs from "fs-extra";

import { systemLog } from "../logging";
import layoutFile, { type LayoutFile, type LayoutPatch } from "../utils/ui/layout-file";
import storageFiles from "./files";
import jsonFile from "./json-file";

// PROD:LAYOUT_STORAGE — the operator's chart workspace (the /live grid, the
// indicator list, the /live drawings) in one file, so every browser, device
// and synced instance shows the same.

/** Reads an older file when it is there; undefined otherwise. */
async function readLegacy(file: string): Promise<unknown> {
  try {
    return (await fs.pathExists(file)) ? await fs.readJSON(file) : undefined;
  } catch (error) {
    systemLog.error(`[runtimeLayout] failed to read ${file}`, error);
    return undefined;
  }
}

/** The layout built from the files used before `layout.json`. */
async function legacy(): Promise<LayoutFile> {
  return layoutFile.fromLegacy({
    drawings: await readLegacy(storageFiles.prod.legacyLiveDrawings),
    indicators: await readLegacy(storageFiles.prod.legacyChartIndicators),
  });
}

/** The stored layout; before `layout.json` exists, what the older files hold. */
async function load(): Promise<LayoutFile> {
  try {
    const file = storageFiles.prod.layout;
    return (await fs.pathExists(file)) ? layoutFile.normalize(await fs.readJSON(file)) : await legacy();
  } catch (error) {
    systemLog.error("[runtimeLayout] failed to read", error);
    return layoutFile.EMPTY;
  }
}

/**
 * Applies a change to one or more sections and returns the stored layout.
 * The first write folds the older files in, then removes them.
 */
async function update(patch: LayoutPatch): Promise<LayoutFile> {
  const created = !(await fs.pathExists(storageFiles.prod.layout));
  const next = await jsonFile.update.atomic(storageFiles.prod.layout, async (current) =>
    layoutFile.apply(current === undefined ? await legacy() : layoutFile.normalize(current), patch),
  );
  if (created) {
    await Promise.all(
      [storageFiles.prod.legacyLiveDrawings, storageFiles.prod.legacyChartIndicators].map((file) =>
        fs.remove(file).catch(() => undefined),
      ),
    );
  }
  return next;
}

const runtimeLayout = { load, update } as const;

export default runtimeLayout;
