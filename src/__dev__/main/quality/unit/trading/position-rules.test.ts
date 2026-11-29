import { describe, expect, it } from "vitest";

import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import positionRules from "@/lib/system/trading/position-rules";
import type { Position, PositionReserveStep } from "@/lib/system/trading/types";

// PROD:MANUAL_POSITION_RULES_EDIT

const OFF: RuntimeAccountTradingConfig = {
  enableWatchLogic: false,
  notes: "",
  stopLossUSDT: 0,
  takeProfitPercent: 0,
  useStopLossPlus: false,
};
const ON: RuntimeAccountTradingConfig = {
  ...OFF,
  enableWatchLogic: true,
  watchMaxNextAveragingLevels: 3,
  watchReserveLevels: 2,
  watchReservePctAlloc: 1,
};

function position(patch: {
  steps?: PositionReserveStep[];
  trading?: RuntimeAccountTradingConfig;
  marginUsdt?: number;
  lastHandledLevel?: number;
  plan?: Position["strategy"]["plan"];
} = {}): Pick<Position, "direction" | "exposure" | "strategy" | "trading"> {
  const steps = patch.steps ?? [];
  return {
    direction: "SHORT",
    exposure: { averageEntryPrice: 70, leverage: 4, marginUsdt: patch.marginUsdt ?? 10, notionalUsdt: 40, quantity: 0.57 },
    strategy: {
      averaging: {
        entryLevel: 1,
        lastHandledLevel: patch.lastHandledLevel ?? 1,
        reserveBaseMarginUsdt: 10,
        reservedRemainingMarginUsdt: steps.filter((step) => step.status === "RESERVED").reduce((sum, step) => sum + step.marginUsdt, 0),
        steps,
      },
      ...(patch.plan ? { plan: patch.plan } : {}),
    } as Position["strategy"],
    trading: patch.trading,
  };
}

function change(params: Partial<Parameters<typeof positionRules.change>[0]> & { trading: RuntimeAccountTradingConfig }) {
  const result = positionRules.change({ accountTrading: OFF, position: position({ trading: OFF }), spendableUsdt: 1000, ...params });
  if ("error" in result) throw new Error(result.error);
  return result;
}

describe("changing the rules of an open position", () => {
  it("changes exit rules without touching the averaging ladder or the reserve", () => {
    const open = position({ trading: OFF });
    const result = change({ position: open, trading: { ...OFF, stopLossUSDT: 5, takeProfitPercent: 2 } });
    expect(result.ladderChanged).toBe(false);
    expect(result.averaging).toBe(open.strategy.averaging);
    expect(result.reserveDeltaUsdt).toBe(0);
    expect(result.trading).toMatchObject({ enableWatchLogic: false, stopLossUSDT: 5, takeProfitPercent: 2 });
    // Sizing stays the position's own: its leverage and its entry margin.
    expect(result.trading).toMatchObject({ exactLeverage: 4, maxEntryMargin: 10, maxEntryMarginPct: 0 });
  });

  it("builds the ladder when averaging is switched on, from the margin held now", () => {
    const result = change({ trading: ON });
    expect(result.ladderChanged).toBe(true);
    // SHORT from level 1: steps at 2, 3, 4; each adds 100% of the running total.
    expect(result.averaging.steps.map((step) => [step.level, step.marginUsdt, step.status])).toEqual([
      [2, 10, "RESERVED"],
      [3, 20, "RESERVED"],
      [4, 40, "UNRESERVED"],
    ]);
    expect(result.averaging.reservedRemainingMarginUsdt).toBe(30);
    expect(result.reserveDeltaUsdt).toBe(30);
    expect(result.averaging.entryLevel).toBe(1);
  });

  it("refuses when the balance cannot fund the extra reserve", () => {
    const result = positionRules.change({ accountTrading: OFF, position: position({ trading: OFF }), spendableUsdt: 12.5, trading: ON });
    expect(result).toEqual({
      error: "Averaging would reserve 30.00 USDT more, but only 12.50 USDT is spendable. Lower the reserved levels or the allocation.",
    });
  });

  it("gives the reserve back when averaging is switched off, and keeps the fills that happened", () => {
    const used: PositionReserveStep = { allocationPct: 1, level: 2, marginUsdt: 10, status: "USED", usedAt: 1, usedPrice: 71 };
    const open = position({
      lastHandledLevel: 2,
      marginUsdt: 20,
      steps: [used, { allocationPct: 1, level: 3, marginUsdt: 20, status: "RESERVED" }, { allocationPct: 1, level: 4, marginUsdt: 40, status: "UNRESERVED" }],
      trading: ON,
    });
    const off = change({ position: open, trading: { ...ON, enableWatchLogic: false } });
    expect(off.averaging.steps).toEqual([used]);
    expect(off.averaging.reservedRemainingMarginUsdt).toBe(0);
    expect(off.reserveDeltaUsdt).toBe(-20);

    // More levels: the used step counts against them, and new steps continue after it.
    const more = change({ position: open, trading: { ...ON, watchMaxNextAveragingLevels: 4, watchReserveLevels: 3 } });
    expect(more.averaging.steps.map((step) => [step.level, step.marginUsdt, step.status])).toEqual([
      [2, 10, "USED"],
      [3, 20, "RESERVED"],
      [4, 40, "RESERVED"],
      [5, 80, "UNRESERVED"],
    ]);
    expect(more.reserveDeltaUsdt).toBe(40);
    // The same settings again change nothing.
    expect(change({ position: open, trading: ON }).ladderChanged).toBe(false);
  });

  it("gives an automatic position its own rules, compared against the account's", () => {
    // No config of its own: it ran under the account's (averaging on) until now.
    const open = position({ steps: [{ allocationPct: 1, level: 2, marginUsdt: 10, status: "RESERVED" }] });
    const result = change({ accountTrading: ON, position: open, trading: { ...ON, stopLossUSDT: 8 } });
    expect(result.ladderChanged).toBe(false);
    expect(result.trading.stopLossUSDT).toBe(8);
  });

  it("switches the next-volatility-point exit on from the latest point, and off", () => {
    const withPlan = position({ plan: { sl: 71, tp: 68 }, trading: OFF });
    expect(change({ exitOnNextVPoint: true, latestVPointT: 5000, position: withPlan, trading: OFF }).plan).toEqual({ sl: 71, tp: 68, vp: 5000 });
    // Already on: the marker it was armed with stays.
    const armed = position({ plan: { tp: 68, vp: 1234 }, trading: OFF });
    expect(change({ exitOnNextVPoint: true, latestVPointT: 5000, position: armed, trading: OFF }).plan).toEqual({ tp: 68, vp: 1234 });
    expect(change({ exitOnNextVPoint: false, position: armed, trading: OFF }).plan).toEqual({ tp: 68 });
    expect(change({ position: armed, trading: OFF }).plan).toEqual({ tp: 68, vp: 1234 });
    // A coin without points arms at 1, so its first point closes the position; an emptied plan is not stored.
    expect(change({ exitOnNextVPoint: true, trading: OFF }).plan).toEqual({ vp: 1 });
    expect(change({ exitOnNextVPoint: false, position: position({ plan: { vp: 9 }, trading: OFF }), trading: OFF }).plan).toBeUndefined();
  });
});
