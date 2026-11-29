import { describe, expect, it } from "vitest";

import liveDrawings from "@/lib/system/utils/ui/live-drawings";

// PROD:LIVE_DRAWINGS

const PLAN = { end: 2_000, entry: 70, id: "p1", side: "SHORT" as const, sl: 71, t: 1_000, tp: [68] };
const MEASURE = { a: { price: 70, t: 1_000 }, b: { price: 68.5, t: 4_000 }, id: "m1" };

describe("live drawings storage", () => {
  it("keeps valid plans and measurements per coin, and drops the rest", () => {
    const stored = liveDrawings.normalize({
      empty: { measures: [], plans: [] },
      sol: {
        measures: [MEASURE, { a: { price: 0, t: 1 }, b: { price: 1, t: 2 }, id: "zero" }, { id: "no-points" }],
        // Fields the chart adds to show a plan are not stored.
        plans: [{ ...PLAN, locked: true, tag: "DRAWING" }, { id: "bad", side: "UP" }],
      },
    });
    expect(stored).toEqual({ SOL: { measures: [MEASURE], plans: [PLAN] } });
    expect(liveDrawings.normalize(null)).toEqual({});
    expect(liveDrawings.normalize([PLAN])).toEqual({});
  });

  it("reads the browser's older plans-only format and the current one", () => {
    expect(liveDrawings.fromBrowser({ SOL: [PLAN] })).toEqual({ SOL: { measures: [], plans: [PLAN] } });
    expect(liveDrawings.fromBrowser({ BTC: { measures: [MEASURE] } })).toEqual({ BTC: { measures: [MEASURE], plans: [] } });
  });

  it("moves the browser's drawings in without duplicating or overwriting the server's", () => {
    const server = { measures: [MEASURE], plans: [{ ...PLAN, entry: 69 }] };
    const browser = {
      measures: [MEASURE, { ...MEASURE, id: "m2" }],
      plans: [PLAN, { ...PLAN, id: "p2" }],
    };
    const merged = liveDrawings.merge(server, browser);
    // The server's copy of a drawing wins; drawings it lacks are added.
    expect(merged.plans.map((plan) => [plan.id, plan.entry])).toEqual([
      ["p1", 69],
      ["p2", 70],
    ]);
    expect(merged.measures.map((measure) => measure.id)).toEqual(["m1", "m2"]);
    expect(liveDrawings.coinOf("solusdt")).toBe("SOL");
  });
});
