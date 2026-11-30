import fs from "fs-extra";
import { afterEach, describe, expect, it } from "vitest";

import storageFiles from "@/lib/system/storage/files";
import runtimeLayout from "@/lib/system/storage/layout";
import chartIndicators from "@/lib/system/utils/ui/chart-indicators";
import layoutFile from "@/lib/system/utils/ui/layout-file";

// PROD:LAYOUT_STORAGE

const IND = {
  v: 1,
  lb: 0,
  p: { f: 1, m: 4, r: 1.5 },
  w: [{ i: "vw1", a: "month", b: [1, 2], c: "#2962ff", h: 1 }],
  t: [{ i: "st1", l: 10, f: 3, s: "4h" }],
  m: [{ i: "em1", l: 200, c: "#aa00ff", s: "4h" }],
};
const PLAN = { end: 2_000, entry: 70, id: "p1", side: "SHORT" as const, sl: 71, t: 1_000, tp: [68] };
const GRID = { c: 2, r: 2, p: [{ s: "SOL", m: "FUTURES" as const, i: "5m", ax: 1 as const }, { s: "BTC", m: "SPOT" as const, i: "1h" }] };

describe("chart layout file", () => {
  afterEach(async () => {
    await Promise.all(
      [storageFiles.prod.layout, storageFiles.prod.legacyLiveDrawings, storageFiles.prod.legacyChartIndicators].map((file) =>
        fs.remove(file),
      ),
    );
  });

  it("keeps the indicator list's compact form through decode and encode", () => {
    const config = chartIndicators.stored.decode(IND);
    expect(config.labels).toBe(false);
    expect(config.vPointSource).toEqual({ mode: "fresh", move: 4, retrace: 1.5 });
    expect(chartIndicators.stored.encode(config)).toEqual(IND);
    expect(chartIndicators.stored.decode(null)).toEqual(chartIndicators.DEFAULT);
  });

  it("cleans every section and drops what is unusable", () => {
    const file = layoutFile.normalize({
      draw: { sol: { plans: [PLAN] }, empty: { plans: [] } },
      grid: { c: 9, r: 0, p: [{ s: "sol", i: "5m", ax: 1 }, { s: "bad coin!" }, { s: "BTC", m: "SPOT", i: "nope" }] },
      ind: { ...IND, m: [...IND.m, { l: -1 }] },
    });
    expect(file.grid).toEqual({ c: 5, r: 1, p: [{ s: "SOL", m: "FUTURES", i: "5m", ax: 1 }, { s: "BTC", m: "SPOT", i: "15m" }] });
    expect(file.ind).toEqual(IND);
    expect(Object.keys(file.draw)).toEqual(["SOL"]);
    expect(layoutFile.normalize([GRID])).toEqual(layoutFile.EMPTY);
  });

  it("applies a change to one section and leaves the others", () => {
    const base = layoutFile.normalize({ draw: { SOL: { plans: [PLAN] } }, grid: GRID, ind: IND });
    const moved = layoutFile.apply(base, { draw: { symbol: "SOL", plans: [], measures: [] } });
    expect(moved.draw).toEqual({});
    expect(moved.grid).toEqual(GRID);
    // An unusable grid leaves the stored one.
    expect(layoutFile.apply(base, { grid: { p: [] } }).grid).toEqual(GRID);
  });

  it("keeps the entry form's last account, sizes per account, vPoint exit and retrace-line percent", () => {
    // PROD:MANUAL_ENTRY_PREFERENCES
    const entry = { a: "2", vp: 1, rp: 2, s: { "2": { m: 15, l: 5 }, "1": { m: 10, l: 3 } } };
    const file = layoutFile.normalize({ entry });
    expect(file.entry).toEqual(entry);
    // Unusable sizes and slugs are dropped; nothing usable leaves no section.
    expect(
      layoutFile.entry.normalize({ a: "bad slug!", rp: 100, vp: true, s: { "2": { m: 0, l: 5 }, "3": { m: 5, l: 200 }, "4": { m: 8, l: 2 } } }),
    ).toEqual({ s: { "4": { m: 8, l: 2 } } });
    expect(layoutFile.normalize({ entry: { a: "" } }).entry).toBeUndefined();
    // A change replaces the section whole and leaves the others.
    const next = layoutFile.apply(layoutFile.normalize({ entry, grid: GRID }), { entry: { a: "1", s: { "1": { m: 20, l: 4 } } } });
    expect(next.entry).toEqual({ a: "1", s: { "1": { m: 20, l: 4 } } });
    expect(next.grid).toEqual(GRID);
  });

  it("folds the older files in on the first write and removes them", async () => {
    await fs.outputJSON(storageFiles.prod.legacyChartIndicators, IND);
    await fs.outputJSON(storageFiles.prod.legacyLiveDrawings, { SOL: { measures: [], plans: [PLAN] } });

    // Read before any write: the older files' content.
    expect((await runtimeLayout.load()).ind).toEqual(IND);

    await runtimeLayout.update({ grid: GRID });
    const stored = await fs.readJSON(storageFiles.prod.layout);
    expect(stored).toEqual({ v: 1, grid: GRID, ind: IND, draw: { SOL: { measures: [], plans: [PLAN] } } });
    expect(await fs.pathExists(storageFiles.prod.legacyChartIndicators)).toBe(false);
    expect(await fs.pathExists(storageFiles.prod.legacyLiveDrawings)).toBe(false);

    await runtimeLayout.update({ draw: { symbol: "BTC", plans: [{ ...PLAN, id: "p2" }] } });
    expect(Object.keys((await runtimeLayout.load()).draw).sort()).toEqual(["BTC", "SOL"]);
  });
});
