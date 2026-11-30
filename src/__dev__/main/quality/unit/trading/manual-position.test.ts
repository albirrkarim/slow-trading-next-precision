import { describe, expect, it } from "vitest";

import guard from "@/lib/precision/guard";
import type { RuntimeContext, RuntimeEngineState, RuntimeEntryDecision } from "@/lib/precision/types";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import entryAction from "@/lib/system/trading/entry-action";
import tradingExit from "@/lib/system/trading/exit";
import manualPosition, { type ManualPositionRequest } from "@/lib/system/trading/manual-position";

import { createTestPosition } from "../../fixtures/position";

// BOTH:MANUAL_POSITION_OWN_CONFIG

const NOW = Date.UTC(2026, 10, 29, 12, 0);

/** Wide account rules: nothing closes a position unless its own config says so. */
const ACCOUNT_TRADING = {
  enableWatchLogic: false,
  maxOpenPositions: 2,
  minEntryAbsLevel: 3,
  notes: "account notes",
  stopLossPercent: 90,
  stopLossUSDT: 0,
  takeProfitPercent: 90,
  useStopLossPlus: false,
} as RuntimeAccountTradingConfig;

function makeContext(options: {
  accountEnabled?: boolean;
  dailyPnlUsdt?: number;
  mark?: number;
  openPositions?: RuntimeEngineState["openPositions"];
  vPoints?: unknown[];
} = {}): RuntimeContext {
  const state = {
    balance: {
      main: { available: 1000, locked: 0, reserved: 0, safeHaven: 0, spendable: 1000, total: 1000 },
    },
    config: {
      accounts: [{ enabled: options.accountEnabled ?? true, name: "Main", slug: "main", trading: ACCOUNT_TRADING }],
      management: { exchangeType: "binance", symbols: ["SOL"], tradingMode: "futures" },
      runtime: { autoEntryDailyPnlLimitUSDT: -30, autoEntryEnabled: true, runnerEnabled: true },
    },
    currentTime: NOW,
    dailyPnlDay: new Date(NOW).toISOString().slice(0, 10),
    dailyPnlUsdt: options.dailyPnlUsdt ?? 0,
    markPriceMap: { SOL: { lastUpdated: NOW, price: options.mark ?? 100 } },
    mode: "sandbox",
    openPositions: options.openPositions ?? [],
    vPointsMap: { SOL: options.vPoints ?? [] },
  } as unknown as RuntimeEngineState;
  return {
    adapter: { exchange: { getFeeRate: () => 0.001, getRoundTripFeeRate: () => 0.002 } },
    helper: {
      getAccountBalance: (slug: string) => state.balance[slug],
      getAccountConfig: (slug: string) =>
        state.config.accounts.find((account) => account.slug === slug)?.trading ?? {},
    },
    state,
  } as unknown as RuntimeContext;
}

function request(patch: Partial<ManualPositionRequest> = {}): ManualPositionRequest {
  return {
    accountSlug: "main",
    direction: "LONG",
    leverage: 4,
    marginUsdt: 20,
    plan: { exp: NOW + 3_600_000, sl: 95, tp: 110 },
    symbol: "sol_usdt",
    trading: { ...ACCOUNT_TRADING, takeProfitPercent: 1 },
    ...patch,
  };
}

function decide(context: RuntimeContext, patch?: Partial<ManualPositionRequest>): RuntimeEntryDecision {
  const decision = manualPosition.decide(context, request(patch));
  if (typeof decision === "string") throw new Error(decision);
  return decision;
}

describe("manual position from /live", () => {
  it("builds an entry decision that carries its own Trading config, sized by the operator", () => {
    const decision = decide(makeContext());

    expect(decision).toMatchObject({ accountSlug: "main", direction: "LONG", manual: true, symbol: "SOL", type: "entry" });
    expect(decision.plan).toEqual({ exp: NOW + 3_600_000, sl: 95, tp: 110 });
    // BOTH:PLAN_TP_RETRACE_PCT — the percent rides on the decision; the entry commit makes it a price.
    expect(decide(makeContext(), { plan: { tp: 110, tpRetracePct: 2 } }).plan).toEqual({ tp: 110, tpRetracePct: 2 });
    expect(decision.entrySignal.investAmount).toBe(20);
    // Exact margin and leverage; entry-only account fields and notes are not frozen.
    expect(decision.trading).toMatchObject({ exactLeverage: 4, maxEntryMargin: 20, maxEntryMarginPct: 0, notes: "", takeProfitPercent: 1 });
    expect(decision.trading).not.toHaveProperty("minEntryAbsLevel");
    expect(decision.trading).not.toHaveProperty("maxOpenPositions");
  });

  it("hangs the averaging ladder on the latest adverse-side vPoint, else starts a fresh one at level 0", () => {
    const bottom = { id: "B_real", l: "B", lvl: -3, p: 99, pct: 6, t: NOW - 60_000 };
    const top = { id: "T_real", l: "T", lvl: 2, p: 101, pct: 6, t: NOW - 60_000 };

    expect(decide(makeContext({ vPoints: [bottom] })).entrySignal).toMatchObject({ id: "B_real", lvl: -3 });
    // A LONG after a top does not rest on that top: own id, level 0, nothing consumed.
    expect(decide(makeContext({ vPoints: [top] })).entrySignal).toMatchObject({ id: `M_SOL_${NOW}`, lvl: 0 });
    expect(decide(makeContext({ vPoints: [top] }), { direction: "SHORT", plan: undefined }).entrySignal).toMatchObject({ id: "T_real", lvl: 2 });
  });

  it("marks the latest existing volatility point so only a newer one closes the position", async () => {
    // BOTH:STRATEGY_PLAN_EXIT — a pivot is stamped with its extreme's time, so
    // "next" is measured from the latest existing pivot, not from the entry.
    const top = { id: "T_real", l: "T", lvl: 2, p: 101, pct: 6, t: NOW - 3_600_000 };
    const context = makeContext({ vPoints: [top] });
    const decision = decide(context, { exitOnNextVPoint: true, plan: undefined });
    expect(decision.plan).toEqual({ vp: top.t });
    expect(decide(makeContext(), { exitOnNextVPoint: true, plan: undefined }).plan).toEqual({ vp: 1 });
    expect(decide(context).plan).not.toHaveProperty("vp");

    const position = createTestPosition({ account: "main", entryPrice: 100, entryTime: NOW, notionalUsdt: 100, quantity: 1, symbol: "SOL" });
    position.strategy.plan = decision.plan;
    expect(await tradingExit.findDecision(context, position)).toBeNull();
    // A bottom confirmed after entry, though its pivot time is before the entry time.
    const bottom = { id: "B_new", l: "B", lvl: 0, p: 99, pct: 6, t: NOW - 600_000 };
    const closed = await tradingExit.findDecision(makeContext({ vPoints: [top, bottom] }), position);
    expect(closed?.tradeDecision.position?.closed?.reason).toBe("PLAN_VPOINT");
  });

  it("stamps a coin rule from that coin's latest point and refuses a coin the engine does not track", () => {
    // BOTH:PLAN_COIN_EXIT
    const top = { id: "T_real", l: "T", lvl: 2, p: 101, pct: 6, t: NOW - 3_600_000 };
    const context = makeContext({ vPoints: [top] });
    const coins = [{ k: "vnew" as const, s: "SOL", side: "B" as const }, { k: "vmove" as const, s: "SOL", up: 3 }];
    expect(decide(context, { plan: { coins } }).plan).toEqual({
      coins: [{ after: top.t, k: "vnew", s: "SOL", side: "B" }, { k: "vmove", s: "SOL", up: 3 }],
    });
    expect(manualPosition.decide(context, request({ plan: { coins: [{ k: "vnew", s: "DOGE" }] } }))).toMatch(
      /DOGE is not tracked by the engine/,
    );
  });

  it("starts with averaging and every exit rule at its off value, so only the plan closes it", async () => {
    // BOTH:MANUAL_POSITION_PLAN_ONLY
    const account = {
      ...ACCOUNT_TRADING,
      enableWatchLogic: true,
      exitOnVPointAbsLevel: 5,
      postAverageStopLoss: { enabled: true, thresholds: [{ maxNetPnlPct: 0, maxNetPnlUsdt: -10, minAveragingCount: 2 }] },
      stopLossPercent: 1,
      stopLossUSDT: 3,
      takeProfitPercent: 2.5,
      useStopLossPlus: true,
      volatilityTargetStopLossPercent: 0.5,
    } as typeof ACCOUNT_TRADING;
    const defaults = manualPosition.config.defaults(account);
    expect(defaults).toMatchObject({
      enableWatchLogic: false,
      exitOnVPointAbsLevel: 0,
      levelBasedPctDriftStopLoss: { enabled: false },
      postAverageRescueExit: { enabled: false },
      // The thresholds stay as the starting point for when it is switched on.
      postAverageStopLoss: { enabled: false, thresholds: [{ maxNetPnlUsdt: -10, minAveragingCount: 2 }] },
      stopLossPercent: 0,
      stopLossUSDT: 0,
      takeProfitPercent: 0,
      useStopLossPlus: false,
      volatilityTargetStopLossPercent: 0,
      volatilityTargetTakeProfitEnabled: false,
    });
    expect(manualPosition.config.activeExitRules(defaults)).toEqual([]);
    expect(manualPosition.config.activeExitRules({ ...defaults, stopLossUSDT: 20 })).toEqual(["Stop loss USDT"]);
    expect(manualPosition.config.activeExitRules(account)).toContain("StopLoss+");

    const position = { ...createTestPosition({ account: "main", entryPrice: 100, notionalUsdt: 100, quantity: 1, symbol: "SOL" }), origin: "manual" as const, trading: defaults };
    // A deep loss, and a gain with the target zone confirmed: no rule fires either way.
    expect(await tradingExit.findDecision(makeContext({ mark: 60 }), position)).toBeNull();
    const top = { id: "T_after", l: "T", lvl: 0, p: 120, pct: 6, t: position.opened.t + 1 };
    expect(await tradingExit.findDecision(makeContext({ mark: 120, vPoints: [top] }), position)).toBeNull();
    // Turning one rule on is enough to make it fire.
    const withStop = { ...position, trading: { ...defaults, stopLossUSDT: 20 } };
    expect((await tradingExit.findDecision(makeContext({ mark: 60 }), withStop))?.tradeDecision.position?.closed?.reason).toBe("STOP_LOSS_BY_USDT_LOSS");

    // The plan still closes it, and so does a forced exit.
    const planned = { ...position, strategy: { ...position.strategy, plan: { sl: 96 } } };
    expect((await tradingExit.findDecision(makeContext({ mark: 95 }), planned))?.tradeDecision.position?.closed?.reason).toBe("PLAN_SL");
    const forced = { ...position, control: { forceExit: { reason: "manual api" } } };
    expect((await tradingExit.findDecision(makeContext({ mark: 95 }), forced))?.tradeDecision.action).toBe("SELL");
  });

  it("refuses a malformed request with the reason", () => {
    const context = makeContext();
    expect(manualPosition.decide(context, request({ plan: { tp: 99 } }))).toMatch(/Take profit 99 must be above/);
    expect(manualPosition.decide(context, request({ plan: { sl: 101 } }))).toMatch(/Stop loss 101 must be below/);
    expect(manualPosition.decide(context, request({ plan: { exp: NOW - 1 } }))).toMatch(/timeout is already in the past/);
    // BOTH:PLAN_TP_RETRACE_PCT
    expect(manualPosition.decide(context, request({ plan: { tp: 110, tpRetracePct: 10 } }))).toMatch(/at or beyond the take profit 110/);
    expect(manualPosition.decide(context, request({ plan: { tpRetracePct: 150 } }))).toMatch(/above 0 and below 100/);
    expect(manualPosition.decide(context, request({ marginUsdt: 0 }))).toMatch(/Margin must be at least/);
    expect(manualPosition.decide(context, request({ leverage: 0 }))).toMatch(/Leverage must be between/);
    expect(manualPosition.decide(context, request({ symbol: "ETH" }))).toMatch(/No price available for ETH/);
  });

  it("passes the guard while New entries is off, but still counts slots and the daily PnL stop", () => {
    const disabled = makeContext({ accountEnabled: false });
    expect(guard.explain(decide(disabled), disabled)).toBeUndefined();
    // A plain forced entry (no own config) keeps honoring the switch.
    const plain = { ...decide(disabled), trading: undefined };
    expect(guard.explain(plain, disabled)).toMatch(/New entries are turned off/);

    const sameCoin = makeContext({ openPositions: [createTestPosition({ account: "main", symbol: "SOL" })] });
    expect(guard.explain(decide(sameCoin), sameCoin)).toMatch(/already has an open SOL position/);

    const full = makeContext({
      openPositions: [
        createTestPosition({ account: "main", symbol: "SUI" }),
        createTestPosition({ account: "main", symbol: "LINK" }),
      ],
    });
    expect(guard.explain(decide(full), full)).toMatch(/maximum of 2 open positions/);

    const stopped = makeContext({ dailyPnlUsdt: -31 });
    expect(guard.explain(decide(stopped), stopped)).toMatch(/reached the daily stop/);
    expect(guard.allows(decide(stopped), stopped)).toBe(false);
  });

  it("fills with the requested margin and leverage and freezes the config on the position", () => {
    const context = makeContext();
    const { position, blockReason } = entryAction.executeWithReason(context, decide(context));

    expect(blockReason).toBeUndefined();
    expect(position).toMatchObject({ origin: "manual", opened: { reason: "MANUAL", source: "MANUAL" } });
    expect(position?.exposure.leverage).toBe(4);
    expect(position?.exposure.marginUsdt).toBeCloseTo(20, 0);
    expect(position?.trading).toMatchObject({ exactLeverage: 4, takeProfitPercent: 1 });
    // An automatic entry carries neither field.
    const auto = entryAction.executeWithReason(context, { ...decide(context), trading: undefined });
    expect(auto.position).not.toHaveProperty("origin");
    expect(auto.position).not.toHaveProperty("trading");
  });

  it("exits by the position's own config and ignores the account's", async () => {
    // −5% on the mark: far inside the account's 90% stop loss.
    const context = makeContext({ mark: 95 });
    const automatic = createTestPosition({ account: "main", entryPrice: 100, notionalUsdt: 100, quantity: 1, symbol: "SOL" });
    expect(await tradingExit.findDecision(context, automatic)).toBeNull();

    const manual = { ...automatic, origin: "manual" as const, trading: { ...ACCOUNT_TRADING, stopLossPercent: 1 } };
    const decision = await tradingExit.findDecision(context, manual);
    expect(decision?.tradeDecision.action).toBe("SELL");
    expect(manualPosition.config.of(context, manual).stopLossPercent).toBe(1);
    expect(manualPosition.config.of(context, automatic).stopLossPercent).toBe(90);
  });
});
