import { describe, expect, it } from "vitest";

import runtimeMcpBalanceGain from "@/lib/system/mcp/balance-gain";

// PROD:MCP_TREASURY_GAIN

const snapshot = (day: string, total: number) => ({
  day,
  timestamp: Date.parse(`${day}T12:00:00.000Z`),
  total,
});

const NOVEMBER = { end: "2026-11-30", start: "2026-11-01" };

describe("treasury_read gain", () => {
  it("measures from the last snapshot before the range to the current balance when the range reaches today", () => {
    const gain = runtimeMcpBalanceGain.compute({
      ...NOVEMBER,
      currentTotal: 110,
      snapshots: [snapshot("2026-10-30", 90), snapshot("2026-10-31", 100), snapshot("2026-11-10", 105)],
      today: "2026-11-27",
    });

    expect(gain).toEqual({
      end: "2026-11-30",
      endDay: "2026-11-27",
      endSource: "current_balance",
      endTotal: 110,
      pct: 10,
      start: "2026-11-01",
      startDay: "2026-10-31",
      startTotal: 100,
      usdt: 10,
    });
  });

  it("closes a past range on its last snapshot, not on today's balance", () => {
    const gain = runtimeMcpBalanceGain.compute({
      end: "2026-10-31",
      start: "2026-10-01",
      currentTotal: 500,
      snapshots: [snapshot("2026-09-30", 200), snapshot("2026-10-20", 180), snapshot("2026-11-05", 400)],
      today: "2026-11-27",
    });

    expect(gain).toMatchObject({
      endDay: "2026-10-20",
      endSource: "snapshot",
      endTotal: 180,
      pct: -10,
      startDay: "2026-09-30",
      usdt: -20,
    });
  });

  it("starts an account that began inside the range from its first snapshot", () => {
    const gain = runtimeMcpBalanceGain.compute({
      ...NOVEMBER,
      currentTotal: 60,
      snapshots: [snapshot("2026-11-12", 50)],
      today: "2026-11-27",
    });

    expect(gain).toMatchObject({ pct: 20, startDay: "2026-11-12", startTotal: 50, usdt: 10 });
  });

  it("returns null without a baseline, without anything to compare, and no percent on a zero baseline", () => {
    expect(
      runtimeMcpBalanceGain.compute({ ...NOVEMBER, currentTotal: 60, snapshots: [], today: "2026-11-27" }),
    ).toBeNull();
    // A past range holding one lone snapshot.
    expect(
      runtimeMcpBalanceGain.compute({
        end: "2026-10-31",
        start: "2026-10-01",
        snapshots: [snapshot("2026-10-10", 50)],
        today: "2026-11-27",
      }),
    ).toBeNull();
    expect(
      runtimeMcpBalanceGain.compute({
        ...NOVEMBER,
        currentTotal: 25,
        snapshots: [snapshot("2026-10-31", 0)],
        today: "2026-11-27",
      }),
    ).toMatchObject({ pct: null, usdt: 25 });
  });

  it("sums only accounts that have a gain into the instance gain", () => {
    const main = runtimeMcpBalanceGain.compute({
      ...NOVEMBER,
      currentTotal: 110,
      snapshots: [snapshot("2026-10-31", 100)],
      today: "2026-11-27",
    });
    const second = runtimeMcpBalanceGain.compute({
      ...NOVEMBER,
      currentTotal: 285,
      snapshots: [snapshot("2026-10-15", 300)],
      today: "2026-11-27",
    });

    expect(runtimeMcpBalanceGain.combine([main, null, second])).toMatchObject({
      endTotal: 395,
      pct: -1.25,
      startDay: "2026-10-15",
      startTotal: 400,
      usdt: -5,
    });
    expect(runtimeMcpBalanceGain.combine([null, undefined])).toBeNull();
  });

  it("rejects malformed or reversed ranges", () => {
    expect(() => runtimeMcpBalanceGain.resolveRange("2026-11-01", undefined)).toThrow(/end must be/);
    expect(() => runtimeMcpBalanceGain.resolveRange("2026-02-30", "2026-03-01")).toThrow(/start must be/);
    expect(() => runtimeMcpBalanceGain.resolveRange("2026-11-30", "2026-11-01")).toThrow(/on or before/);
  });
});
