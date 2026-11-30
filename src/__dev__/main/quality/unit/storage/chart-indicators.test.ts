import fs from "fs-extra";
import { afterEach, describe, expect, it } from "vitest";

import runtimeChartIndicators from "@/lib/system/storage/chart-indicators";
import storageFiles from "@/lib/system/storage/files";
import chartIndicators from "@/lib/system/utils/ui/chart-indicators";

// PROD:CHART_INDICATORS_STORAGE

const STORED = {
  v: 1,
  lb: 0,
  p: { f: 1, m: 4, r: 1.5 },
  w: [{ i: "vw1", a: "month", b: [1, 2], c: "#2962ff", h: 1 }],
  t: [{ i: "st1", l: 10, f: 3, s: "4h" }],
  m: [{ i: "em1", l: 200, c: "#aa00ff", s: "4h" }],
};

describe("chart indicators storage", () => {
  afterEach(async () => {
    await fs.remove(storageFiles.prod.chartIndicators);
  });

  it("keeps the compact stored form through decode and encode", () => {
    const config = chartIndicators.stored.decode(STORED);
    expect(config.labels).toBe(false);
    expect(config.plan).toBe(true);
    expect(config.vPointSource).toEqual({ mode: "fresh", move: 4, retrace: 1.5 });
    expect(config.vwaps[0]).toMatchObject({ anchor: "month", id: "vw1", visible: false });
    expect(chartIndicators.stored.encode(config)).toEqual({ ...STORED, p: { f: 1, m: 4, r: 1.5 } });
  });

  it("drops malformed entries and falls back to defaults", () => {
    const config = chartIndicators.stored.decode({ m: [{ l: 0 }, { i: "ok", l: 20, c: "#ff6d00" }], t: "bad" });
    expect(config.emas.map((item) => item.id)).toEqual(["ok"]);
    expect(config.supertrends).toEqual([]);
    expect(chartIndicators.stored.decode(null)).toEqual(chartIndicators.DEFAULT);
    expect(chartIndicators.stored.isStored([STORED])).toBe(false);
  });

  it("saves on the server and reads back; nothing saved yet reads as null", async () => {
    expect(await runtimeChartIndicators.load()).toBeNull();
    await runtimeChartIndicators.save({ ...STORED, m: [...STORED.m, { l: -1 }] });
    // Written compact, with the malformed EMA dropped.
    expect(await fs.readJSON(storageFiles.prod.chartIndicators)).toEqual(STORED);
    const loaded = await runtimeChartIndicators.load();
    expect(loaded?.emas.map((item) => item.length)).toEqual([200]);
  });
});
