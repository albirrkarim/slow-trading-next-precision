import { describe, expect, it } from "vitest";

import type { RuntimeContext, RuntimeEngineState } from "@/lib/precision/types";
import type { Position, PositionPlan } from "@/lib/system/trading";
import tradingExit from "@/lib/system/trading/exit";
import planExit from "@/lib/system/trading/plan-exit";
import monitoring from "@/lib/precision/monitoring";
import positions from "@/lib/precision/utils/positions";

import { createTestPosition } from "../../fixtures/position";

const NOW = Date.UTC(2026, 9, 14, 12, 0);

function makeContext(mark: number, currentTime = NOW): RuntimeContext {
  const state = {
    config: {
      accounts: [
        {
          enabled: true,
          slug: "binance-1",
          // Wide account rules so only the plan can close the position.
          trading: { stopLossPercent: 90, stopLossUSDT: 0, takeProfitPercent: 90, useStopLossPlus: false },
        },
      ],
      management: { exchangeType: "binance", symbols: ["SUI"], tradingMode: "futures" },
      runtime: {},
    },
    currentTime,
    markPriceMap: { SUI: { lastUpdated: currentTime, price: mark } },
    mode: "backtest",
    openPositions: [],
    vPointsMap: {},
  } as unknown as RuntimeEngineState;
  return {
    adapter: { exchange: { getFeeRate: () => 0.001, getRoundTripFeeRate: () => 0.002 } },
    helper: {
      getAccountConfig: (slug: string) =>
        state.config.accounts.find((account) => account.slug === slug)?.trading ?? {},
    },
    state,
  } as unknown as RuntimeContext;
}

function planned(plan: PositionPlan, direction: Position["direction"] = "LONG"): Position {
  const position = createTestPosition({ direction, entryPrice: 100, quantity: 1, notionalUsdt: 100 });
  position.strategy.plan = plan;
  return position;
}

describe("strategy plan exit levels", () => {
  // BOTH:STRATEGY_PLAN_EXIT — absolute TP/SL prices and a timeout set by the
  // strategy at entry; the shared exit path enforces them in every mode.

  it("closes a LONG at TP once the mark reaches it, and at SL below it", () => {
    const plan = { sl: 95, tp: 110 };
    expect(planExit.evaluate({ direction: "LONG", plan, price: 109.9, t: NOW })).toBeNull();
    expect(planExit.evaluate({ direction: "LONG", plan, price: 110, t: NOW })).toEqual({ level: 110, reason: "PLAN_TP" });
    expect(planExit.evaluate({ direction: "LONG", plan, price: 95, t: NOW })).toEqual({ level: 95, reason: "PLAN_SL" });
  });

  it("mirrors the levels for a SHORT", () => {
    const plan = { sl: 105, tp: 90 };
    expect(planExit.evaluate({ direction: "SHORT", plan, price: 95, t: NOW })).toBeNull();
    expect(planExit.evaluate({ direction: "SHORT", plan, price: 89, t: NOW })?.reason).toBe("PLAN_TP");
    expect(planExit.evaluate({ direction: "SHORT", plan, price: 105.5, t: NOW })?.reason).toBe("PLAN_SL");
  });

  it("times out at exp and prefers SL when a mis-ordered plan hits both prices", () => {
    expect(planExit.evaluate({ direction: "LONG", plan: { exp: NOW }, price: 100, t: NOW - 1 })).toBeNull();
    expect(planExit.evaluate({ direction: "LONG", plan: { exp: NOW }, price: 100, t: NOW })?.reason).toBe("PLAN_TIMEOUT");
    expect(planExit.evaluate({ direction: "LONG", plan: { sl: 101, tp: 99 }, price: 100, t: NOW })?.reason).toBe("PLAN_SL");
  });

  it("closes on the next volatility point, top or bottom, and only on a newer one", () => {
    const plan = { vp: NOW - 60_000 };
    const at = (latestVPointT?: number) => planExit.evaluate({ direction: "LONG", latestVPointT, plan, price: 100, t: NOW });
    // The point that existed at entry, an older one, and a coin without points do nothing.
    expect(at(NOW - 60_000)).toBeNull();
    expect(at(NOW - 120_000)).toBeNull();
    expect(at(undefined)).toBeNull();
    expect(at(NOW - 30_000)).toEqual({ level: NOW - 30_000, reason: "PLAN_VPOINT" });
    // SL and TP still win when they trigger on the same pass.
    expect(planExit.evaluate({ direction: "LONG", latestVPointT: NOW, plan: { ...plan, sl: 101 }, price: 100, t: NOW })?.reason).toBe("PLAN_SL");
    expect(planExit.normalize({ vp: NOW })).toEqual({ vp: NOW });
  });

  it("says why a plan cannot be set at the current price", () => {
    const check = (direction: "LONG" | "SHORT", plan: PositionPlan, price = 100) =>
      planExit.invalidReason({ direction, now: NOW, plan, price });
    // Levels on their own sides, a timeout ahead, and an empty plan are fine.
    expect(check("LONG", { exp: NOW + 1, sl: 95, tp: 110 })).toBeUndefined();
    expect(check("SHORT", { sl: 105, tp: 90 })).toBeUndefined();
    expect(check("LONG", {})).toBeUndefined();
    // A level the price has already reached would close the position on the next pass.
    expect(check("LONG", { tp: 100 })).toBe("Take profit 100 must be above the current price 100.");
    expect(check("SHORT", { tp: 101 })).toBe("Take profit 101 must be below the current price 100.");
    expect(check("LONG", { sl: 100.5 })).toBe("Stop loss 100.5 must be below the current price 100.");
    expect(check("SHORT", { sl: 99 })).toBe("Stop loss 99 must be above the current price 100.");
    expect(check("LONG", { exp: NOW })).toBe("The timeout is already in the past.");
    // The next-volatility-point exit is never a reason to refuse.
    expect(check("LONG", { vp: NOW - 1 })).toBeUndefined();
  });

  it("drops unusable levels and stores no empty plan", () => {
    expect(planExit.normalize({ exp: Number.NaN, sl: 0, tp: 110 })).toEqual({ tp: 110 });
    expect(planExit.normalize({ sl: -1 })).toBeUndefined();
    expect(planExit.normalize(undefined)).toBeUndefined();
  });

  it("sells the whole position at the mark through the shared exit path", async () => {
    const position = planned({ sl: 95, tp: 110 });

    expect(await tradingExit.findDecision(makeContext(105), position)).toBeNull();

    const decision = await tradingExit.findDecision(makeContext(111), position);
    expect(decision?.tradeDecision.action).toBe("SELL");
    expect(decision?.tradeDecision.amount).toBe(1);
    expect(decision?.tradeDecision.position?.closed).toMatchObject({ price: 111, reason: "PLAN_TP", t: NOW });
    // The evaluated position is a clone — the open one stays open.
    expect(position.closed).toBeUndefined();
  });

  it("closes on the first pass after the timeout regardless of price", async () => {
    const position = planned({ exp: NOW });
    const decision = await tradingExit.findDecision(makeContext(100, NOW + 60_000), position);
    expect(decision?.tradeDecision.position?.closed?.reason).toBe("PLAN_TIMEOUT");
  });

  it("arms the TP retrace line once the mark is past it on the profit side", () => {
    // BOTH:PLAN_TP_RETRACE
    const plan = { tp: 110, tpRetracePrice: 104 };
    // Not past it yet: nothing changes (the same object comes back).
    expect(planExit.arm({ direction: "LONG", plan, price: 104, t: NOW })).toBe(plan);
    expect(planExit.arm({ direction: "LONG", plan, price: 104.5, t: NOW })).toEqual({ ...plan, tpRetraceArmedAt: NOW });
    // SHORT: past it means below.
    const short = { tp: 90, tpRetracePrice: 96 };
    expect(planExit.arm({ direction: "SHORT", plan: short, price: 97, t: NOW })).toBe(short);
    expect(planExit.arm({ direction: "SHORT", plan: short, price: 95.5, t: NOW })?.tpRetraceArmedAt).toBe(NOW);
    // Already armed: kept as it was.
    const armed = { ...plan, tpRetraceArmedAt: NOW - 1 };
    expect(planExit.arm({ direction: "LONG", plan: armed, price: 108, t: NOW })).toBe(armed);
  });

  it("closes at the retrace line or worse only once armed, and TP still closes first", () => {
    // BOTH:PLAN_TP_RETRACE
    const waiting = { sl: 95, tp: 110, tpRetracePrice: 104 };
    expect(planExit.evaluate({ direction: "LONG", plan: waiting, price: 103, t: NOW })).toBeNull();
    const armed = { ...waiting, tpRetraceArmedAt: NOW - 60_000 };
    expect(planExit.evaluate({ direction: "LONG", plan: armed, price: 104.1, t: NOW })).toBeNull();
    expect(planExit.evaluate({ direction: "LONG", plan: armed, price: 104, t: NOW })).toEqual({ level: 104, reason: "PLAN_TP_RETRACE" });
    expect(planExit.evaluate({ direction: "LONG", plan: armed, price: 110, t: NOW })?.reason).toBe("PLAN_TP");
    const short = { tp: 90, tpRetraceArmedAt: NOW, tpRetracePrice: 96 };
    expect(planExit.evaluate({ direction: "SHORT", plan: short, price: 96.2, t: NOW })?.reason).toBe("PLAN_TP_RETRACE");
    // The arming time is only kept with a line.
    expect(planExit.normalize({ tp: 110, tpRetraceArmedAt: NOW })).toEqual({ tp: 110 });
  });

  it("sells at an armed retrace line through the shared exit path", async () => {
    // BOTH:PLAN_TP_RETRACE
    const position = planned({ tp: 110, tpRetraceArmedAt: NOW - 60_000, tpRetracePrice: 104 });
    expect(await tradingExit.findDecision(makeContext(105), position)).toBeNull();
    const decision = await tradingExit.findDecision(makeContext(103.5), position);
    expect(decision?.tradeDecision.position?.closed).toMatchObject({ price: 103.5, reason: "PLAN_TP_RETRACE" });
  });

  it("arms the retrace line on the open position during a monitoring pass", async () => {
    // BOTH:PLAN_TP_RETRACE — the exit decision works on a copy, so arming
    // happens on the open position itself and is saved with it.
    const position = planned({ tp: 110, tpRetracePrice: 104 });
    const context = makeContext(105);
    (context.adapter as any).onStateChange = async () => undefined;
    context.state.openPositions.push(position);
    await monitoring.position.monitor(context, position);
    expect(position.strategy.plan?.tpRetraceArmedAt).toBe(NOW);
    expect(position.lastMonitoringStage?.stage).toBe("speedup");
  });

  it("checks a position with an armed retrace line every Speedup pass", () => {
    // BOTH:PLAN_TP_RETRACE
    const armed = planned({ tpRetraceArmedAt: NOW, tpRetracePrice: 104 });
    armed.pnl.netPct = 0.2;
    expect(positions.getSpeedupReasons({ position: armed })).toContain("TP_RETRACE_ARMED");
    const waiting = planned({ tpRetracePrice: 104 });
    waiting.pnl.netPct = 0.2;
    expect(positions.getSpeedupReasons({ position: waiting })).not.toContain("TP_RETRACE_ARMED");
  });

  it("turns an entry's retrace-line percent into a price from the fill price", () => {
    // BOTH:PLAN_TP_RETRACE_PCT
    expect(planExit.atEntry({ direction: "LONG", entry: 100, plan: { tp: 104, tpRetracePct: 2 } })).toEqual({ tp: 104, tpRetracePrice: 102 });
    expect(planExit.atEntry({ direction: "SHORT", entry: 100, plan: { tp: 96, tpRetracePct: 2 } })).toEqual({ tp: 96, tpRetracePrice: 98 });
    // The percent is never stored, and a line given as a price wins.
    expect(planExit.atEntry({ direction: "LONG", entry: 100, plan: { tpRetracePct: 2, tpRetracePrice: 103 } })).toEqual({ tpRetracePrice: 103 });
    // An unusable percent leaves no line; a plan without one is only cleaned.
    expect(planExit.atEntry({ direction: "LONG", entry: 100, plan: { sl: 95, tpRetracePct: 100 } })).toEqual({ sl: 95 });
    expect(planExit.atEntry({ direction: "LONG", entry: 100, plan: { tpRetracePct: 0 } })).toBeUndefined();
    expect(planExit.atEntry({ direction: "LONG", entry: 100, plan: { sl: 95 } })).toEqual({ sl: 95 });

    // The created line waits like one set by hand: passed first, then a move back closes.
    const plan = planExit.atEntry({ direction: "LONG", entry: 100, plan: { tp: 104, tpRetracePct: 2 } });
    expect(planExit.evaluate({ direction: "LONG", plan, price: 101.5, t: NOW })).toBeNull();
    const armed = planExit.arm({ direction: "LONG", plan, price: 102.1, t: NOW });
    expect(armed?.tpRetraceArmedAt).toBe(NOW);
    expect(planExit.evaluate({ direction: "LONG", plan: armed, price: 102, t: NOW })?.reason).toBe("PLAN_TP_RETRACE");
  });

  it("refuses a retrace-line percent that is out of range or would sit beyond the take profit", () => {
    // BOTH:PLAN_TP_RETRACE_PCT
    const check = (plan: PositionPlan, direction: "LONG" | "SHORT" = "LONG") =>
      planExit.invalidReason({ direction, now: NOW, plan, price: 100 });
    expect(check({ tp: 104, tpRetracePct: 2 })).toBeUndefined();
    expect(check({ tpRetracePct: 2 })).toBeUndefined();
    // 0 means no automatic line.
    expect(check({ tpRetracePct: 0 })).toBeUndefined();
    expect(check({ tpRetracePct: -1 })).toMatch(/above 0 and below 100/);
    expect(check({ tpRetracePct: 100 })).toMatch(/above 0 and below 100/);
    expect(check({ tp: 104, tpRetracePct: 4 })).toMatch(/at or beyond the take profit 104/);
    expect(check({ tp: 96, tpRetracePct: 5 }, "SHORT")).toMatch(/at or beyond the take profit 96/);
  });

  describe("coin rules", () => {
    // BOTH:PLAN_COIN_EXIT — a position can close on a volatility point of any tracked coin.
    const point = (patch: Record<string, unknown>) => ({ id: "p", l: "T", lvl: 1, p: 100, pct: 5, t: NOW - 3_600_000, ...patch });
    const pointsOf = (map: Record<string, unknown[]>) => (symbol: string) => map[symbol] as never;

    it("keeps only rules that can hold, in their stored form", () => {
      expect(
        planExit.coins.normalize([
          { down: 2, k: "vmove", s: "btc_usdt", up: "3" },
          { k: "vmove", s: "BTC" },
          { k: "vnew", min: 3.7, s: "ETH", side: "B" },
          { k: "vnew", min: 0, s: "ETH", side: "X" },
          { k: "other", s: "ETH" },
          { k: "vnew", s: "bad symbol!" },
        ]),
      ).toEqual([
        { down: 2, k: "vmove", s: "BTC" },
        { k: "vnew", min: 3, s: "ETH", side: "B" },
        { k: "vnew", s: "ETH" },
      ]);
      expect(planExit.coins.normalize([])).toBeUndefined();
      expect(planExit.normalize({ coins: [{ k: "vmove", s: "BTC", up: 2 }] })).toEqual({ coins: [{ k: "vmove", s: "BTC", up: 2 }] });
    });

    it("closes when the coin's latest point has risen or dropped enough, either one", () => {
      const plan = { coins: [{ down: 2, k: "vmove" as const, s: "BTC", up: 3 }] };
      const check = (latest: Record<string, unknown>) =>
        planExit.evaluate({ coinPoints: pointsOf({ BTC: [point({ t: NOW - 7_200_000 }), point(latest)] }), direction: "LONG", plan, price: 100, t: NOW });
      expect(check({ maxDownPct: 1.9, maxUpPct: 2.9 })).toBeNull();
      expect(check({ maxDownPct: 0.4, maxUpPct: 3.1 })).toMatchObject({ level: 3.1, reason: "PLAN_COIN" });
      expect(check({ maxDownPct: 2, maxUpPct: 0 })?.note).toBe("BTC dropped 2.00% from its latest volatility point (limit 2%)");
      // Only the latest point counts: an older point's move does not.
      expect(
        planExit.evaluate({ coinPoints: pointsOf({ BTC: [point({ maxUpPct: 9 }), point({ maxUpPct: 1 })] }), direction: "LONG", plan, price: 100, t: NOW }),
      ).toBeNull();
      // Without the engine's points, or for a coin it has none of, the rule is skipped.
      expect(planExit.evaluate({ direction: "LONG", plan, price: 100, t: NOW })).toBeNull();
      expect(planExit.evaluate({ coinPoints: pointsOf({}), direction: "LONG", plan, price: 100, t: NOW })).toBeNull();
    });

    it("closes on a point newer than the rule's marker, by side and level", () => {
      const old = point({ l: "T", lvl: 2, t: NOW - 7_200_000 });
      const rule = { after: old.t, k: "vnew" as const, min: 3, s: "BTC", side: "B" as const };
      const check = (points: unknown[]) =>
        planExit.evaluate({ coinPoints: pointsOf({ BTC: points }), direction: "SHORT", plan: { coins: [rule] }, price: 100, t: NOW });
      expect(check([old])).toBeNull();
      // A new top, or a bottom below the level, does not count.
      expect(check([old, point({ l: "T", lvl: 3, t: NOW - 600_000 })])).toBeNull();
      expect(check([old, point({ l: "B", lvl: -2, t: NOW - 600_000 })])).toBeNull();
      // A matching bottom closes, also when another point followed it.
      const bottom = point({ l: "B", lvl: -3, t: NOW - 600_000 });
      expect(check([old, bottom, point({ l: "T", lvl: 1, t: NOW - 60_000 })])).toEqual({
        level: bottom.t,
        note: "BTC printed a new bottom, level -3",
        reason: "PLAN_COIN",
      });
      // A rule that was never stamped cannot tell new from old.
      const { after: _after, ...unstamped } = rule;
      expect(
        planExit.evaluate({ coinPoints: pointsOf({ BTC: [old, bottom] }), direction: "SHORT", plan: { coins: [unstamped] }, price: 100, t: NOW }),
      ).toBeNull();
    });

    it("stamps a new rule from the coin's latest point and keeps a saved rule's marker", () => {
      const points = pointsOf({ BTC: [point({ t: 500 }), point({ t: 900 })] });
      const stamped = planExit.coins.stamp({
        points,
        // A marker sent with the request is ignored.
        rules: [{ after: 1, k: "vnew", s: "BTC" }, { k: "vnew", s: "ETH", side: "T" }, { k: "vmove", s: "BTC", up: 2 }],
      });
      expect(stamped).toEqual([
        { after: 900, k: "vnew", s: "BTC" },
        { after: 1, k: "vnew", s: "ETH", side: "T" },
        { k: "vmove", s: "BTC", up: 2 },
      ]);
      // The same rule saved again keeps its marker; a changed one starts from now.
      expect(
        planExit.coins.stamp({
          existing: [{ after: 500, k: "vnew", s: "BTC" }],
          points,
          rules: [{ k: "vnew", s: "BTC" }, { k: "vnew", min: 2, s: "BTC" }],
        }),
      ).toEqual([
        { after: 500, k: "vnew", s: "BTC" },
        { after: 900, k: "vnew", min: 2, s: "BTC" },
      ]);
      expect(planExit.coins.stamp({ points, rules: [] })).toBeUndefined();
    });

    it("refuses a coin the engine does not track and a move rule that already holds", () => {
      const coinPoints = pointsOf({ BTC: [point({ maxUpPct: 2.5 })] });
      const check = (coins: PositionPlan["coins"]) =>
        planExit.invalidReason({ coinPoints, direction: "LONG", now: NOW, plan: { coins }, price: 100 });
      expect(check([{ k: "vmove", s: "BTC", up: 3 }, { k: "vnew", s: "BTC" }])).toBeUndefined();
      expect(check([{ k: "vnew", s: "DOGE" }])).toMatch(/DOGE is not tracked by the engine/);
      expect(check([{ k: "vmove", s: "BTC", up: 2 }])).toMatch(/Already true: BTC rose 2.50%/);
      // Without the engine's points the rules are not checked.
      expect(planExit.invalidReason({ direction: "LONG", now: NOW, plan: { coins: [{ k: "vnew", s: "DOGE" }] }, price: 100 })).toBeUndefined();
    });

    it("says each rule in words", () => {
      expect(planExit.coins.describe({ down: 2, k: "vmove", s: "BTC", up: 3 })).toBe("BTC rises 3% or drops 2% from its latest volatility point");
      expect(planExit.coins.describe({ k: "vnew", min: 3, s: "BTC", side: "B" })).toBe("BTC prints a new bottom at level 3 or beyond");
      expect(planExit.coins.describe({ k: "vnew", s: "ETH" })).toBe("ETH prints a new volatility point");
    });

    it("sells through the shared exit path on another coin's point", async () => {
      const position = planned({ coins: [{ k: "vmove", s: "BTC", up: 2 }] });
      const context = makeContext(100);
      context.state.vPointsMap.BTC = [point({ maxUpPct: 1 })] as never;
      expect(await tradingExit.findDecision(context, position)).toBeNull();
      context.state.vPointsMap.BTC = [point({ maxUpPct: 2.4 })] as never;
      const decision = await tradingExit.findDecision(context, position);
      expect(decision?.tradeDecision.position?.closed?.reason).toBe("PLAN_COIN");
      expect(decision?.tradeDecision.reason).toContain("coin rule: BTC rose 2.40% from its latest volatility point");
    });
  });

  it("leaves positions without a plan to the account rules", async () => {
    const position = createTestPosition({ entryPrice: 100, quantity: 1, notionalUsdt: 100 });
    expect(await tradingExit.findDecision(makeContext(111), position)).toBeNull();
  });
});
