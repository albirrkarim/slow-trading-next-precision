import { describe, expect, it } from "vitest";

import planCoinDrafts from "@/lib/system/utils/ui/plan-coin-drafts";

// BOTH:PLAN_COIN_EXIT — the forms' "Close on a coin" rows.

describe("plan coin rows", () => {
  it("turns rows into rules and back, leaving out rows that cannot hold", () => {
    const rows = planCoinDrafts.fromRules([
      { down: 2, k: "vmove", s: "BTC" },
      { after: 900, k: "vnew", min: 3, s: "ETH", side: "B" },
    ]);
    expect(rows.map(({ id: _id, ...row }) => row)).toEqual([
      { down: "2", k: "vmove", min: "", s: "BTC", side: "", up: "" },
      { down: "", k: "vnew", min: "3", s: "ETH", side: "B", up: "" },
    ]);
    // The marker is the engine's: it never comes back from the form.
    expect(planCoinDrafts.toRules(rows)).toEqual([
      { down: 2, k: "vmove", s: "BTC" },
      { k: "vnew", min: 3, s: "ETH", side: "B" },
    ]);

    const blank = planCoinDrafts.blank("BTC");
    expect(planCoinDrafts.incomplete(blank)).toBe(true);
    expect(planCoinDrafts.incomplete({ ...blank, up: "1.5" })).toBe(false);
    expect(planCoinDrafts.incomplete({ ...blank, k: "vnew" })).toBe(false);
    expect(planCoinDrafts.toRules([blank])).toEqual([]);
  });

  it("compares rule lists without their markers", () => {
    const saved = [{ after: 900, k: "vnew" as const, s: "BTC" }];
    expect(planCoinDrafts.same([{ k: "vnew", s: "BTC" }], saved)).toBe(true);
    expect(planCoinDrafts.same([{ k: "vnew", s: "BTC", side: "T" }], saved)).toBe(false);
    expect(planCoinDrafts.same([], undefined)).toBe(true);
  });

  it("lists the coins the engine tracks: its list, BTC and coins with an open position", () => {
    expect(planCoinDrafts.tracked({ config: { symbols: ["sol", "ETH"] }, openPositions: [{ symbol: "AAVE" }] })).toEqual([
      "AAVE",
      "BTC",
      "ETH",
      "SOL",
    ]);
  });
});
