import fs from "fs-extra";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MINUTE_MS = 60_000;

const mocks = vi.hoisted(() => ({
  central: vi.fn(async () => true),
  createInitialBalance: vi.fn(() => ({})),
  createInitialVPointsMap: vi.fn(async () => ({})),
  createProgressLogger: vi.fn(() => () => undefined),
  engineStart: vi.fn(async () => undefined),
  engines: [] as Array<{ adapter: any; state: any }>,
  prepareDataset: vi.fn(),
  snapshotAccountBalances: vi.fn(() => ({})),
}));

vi.mock("@/lib/system/notification", () => ({
  monitorNotif: { run: vi.fn(async () => undefined) },
  systemNotif: { central: mocks.central },
}));

vi.mock("@/lib/system/logging", () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  systemLog: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/lib/precision", () => ({
  RuntimeEngine: vi.fn(function RuntimeEngine(this: any, state: any, adapter: any) {
    this.state = state;
    this.adapter = adapter;
    this.start = mocks.engineStart;
    mocks.engines.push({ adapter, state });
  }),
}));

vi.mock("@/lib/dev/backtestPrecision/backtest/data", () => ({
  preparePrecisionDataset: mocks.prepareDataset,
}));

vi.mock("@/lib/dev/backtestPrecision/backtest/utils", () => ({
  createInitialBalance: mocks.createInitialBalance,
  createInitialVPointsMap: mocks.createInitialVPointsMap,
  createProgressLogger: mocks.createProgressLogger,
  snapshotAccountBalances: mocks.snapshotAccountBalances,
}));

import { TradingMode } from "@/lib/exchange";
import { precisionBacktest } from "@/lib/dev/backtestPrecision/backtest";
import { VPOINT_WARMUP_MS } from "@/lib/dev/backtestPrecision/backtest/backtest-precision-types";
import backtestBlackSwan from "@/lib/dev/backtestPrecision/backtest/black-swan";
import guard from "@/lib/precision/guard";
import { createRuntimeHelper } from "@/lib/precision/helper";
import monitoring from "@/lib/precision/monitoring";
import schedule from "@/lib/precision/monitoring/schedule";
import type {
  RuntimeContext,
  RuntimeEngineAdapter,
  RuntimeEngineState,
} from "@/lib/precision/types";
import tradingExit from "@/lib/system/trading/exit";
import blackSwan, {
  type BlackSwanState,
} from "@/lib/system/trading/black-swan";
import type { Kline } from "@/lib/system/types";
import { createTestPosition } from "../../fixtures/position";
import oct11Fixture from "../../fixtures/black-swan-oct11.json";

const NOW = Date.UTC(2026, 8, 3, 10, 4);
const DATASET_START = Date.UTC(2024, 0, 1);
const realMonitor = monitoring.position.monitor;

function candle(openTime: number, close: number): Kline {
  return [
    openTime,
    String(close),
    String(close),
    String(close),
    String(close),
    "1",
    openTime + MINUTE_MS - 1,
  ] as never;
}

function windowCandles(now: number, latestClose: number, crashMinutes = 2): Kline[] {
  const latestOpen = Math.floor(now / MINUTE_MS) * MINUTE_MS - MINUTE_MS;
  const candles: Kline[] = [];
  for (
    let open = latestOpen - 64 * MINUTE_MS;
    open <= latestOpen;
    open += MINUTE_MS
  ) {
    candles.push(
      candle(
        open,
        open > latestOpen - crashMinutes * MINUTE_MS ? latestClose : 100,
      ),
    );
  }
  return candles;
}

function klinesReturning(
  bySymbol: Record<string, Kline[] | ((endTime: number) => Kline[])>,
) {
  return vi.fn(async (params: any) => {
    const base = String(params.symbol)
      .replace(/_?USDT$/, "")
      .toUpperCase();
    const candles = bySymbol[base];
    return typeof candles === "function"
      ? candles(Number(params.endTime))
      : (candles ?? []);
  });
}

interface HookContextOptions {
  balance?: Record<string, unknown>;
  blackSwan?: unknown;
  getKlines?: ReturnType<typeof vi.fn>;
  positions?: unknown[];
  realHelper?: boolean;
  symbols?: string[];
  tradingMode?: string;
  updateMarkPrice?: ReturnType<typeof vi.fn>;
}

function makeContext(options: HookContextOptions = {}, now = NOW) {
  const state = {
    balance: options.balance ?? {},
    config: {
      accounts: [
        { enabled: true, slug: "acc-1", trading: {} },
        { enabled: false, slug: "acc-2", trading: {} },
      ],
      management: {
        blackSwan: options.blackSwan ?? { enabled: true },
        exchangeType: "binance",
        symbols: options.symbols ?? ["SUI"],
        tradingMode: options.tradingMode ?? "futures",
      },
      runtime: {
        autoEntryEnabled: true,
        autoExitEnabled: true,
        runnerEnabled: true,
      },
    },
    currentTime: now,
    markPriceMap: {},
    mode: "backtest",
    openPositions: options.positions ?? [],
    vPointsMap: {},
  } as unknown as RuntimeEngineState;

  const adapter = {
    exchange: { getFeeRate: () => 0, getRoundTripFeeRate: () => 0 },
    market: {
      getKlines: options.getKlines ?? vi.fn(async () => []),
    },
    onAction: vi.fn(async () => null),
    onExit: vi.fn(async () => undefined),
    onNotif: () => true,
  } as unknown as RuntimeEngineAdapter;

  const helper = options.realHelper
    ? createRuntimeHelper(state, adapter)
    : ({
        market: {
          updateMarkPrice:
            options.updateMarkPrice ?? vi.fn(async () => undefined),
        },
      } as unknown as RuntimeContext["helper"]);

  const context = { adapter, helper, state } as RuntimeContext;
  return { adapter, context, helper, state };
}

function entryDecision() {
  return {
    accountSlug: "acc-1",
    direction: "LONG",
    message: "test",
    symbol: "SUI",
    type: "entry",
  } as never;
}

function averagingDecision() {
  return {
    accountSlug: "acc-1",
    message: "test",
    position: { control: {} },
    recommendation: {},
    symbol: "SUI",
    type: "averaging",
  } as never;
}

function exitDecision() {
  return {
    accountSlug: "acc-1",
    message: "test",
    position: { control: { forceExit: { reason: "x" } } },
    symbol: "SUI",
    tradeDecision: {},
    type: "exit",
  } as never;
}

describe("backtestBlackSwan.riskSentinel", () => {
  let monitorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    monitorSpy = vi
      .spyOn(monitoring.position, "monitor")
      .mockImplementation(async () => undefined);
  });

  afterEach(() => {
    monitorSpy.mockRestore();
  });

  it("reports NORMAL on healthy BTC candles and never reads breadth", async () => {
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 100) });
    const { context, state } = makeContext({ getKlines });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(state.blackSwanProtective).toBe(false);
    expect(patch?.summary).toMatch(/NORMAL \(HEALTHY\)/);
    expect(patch?.symbols).toBe(1);
    expect(getKlines).toHaveBeenCalledTimes(1);
    expect(monitorSpy).not.toHaveBeenCalled();
    expect(mocks.central).not.toHaveBeenCalled();
  });

  it("requests the closed 1m 65-minute BTC window at simulated now for each market type", async () => {
    for (const [tradingMode, marketType] of [
      ["futures", "FUTURES"],
      ["spot", "SPOT"],
    ] as const) {
      const getKlines = klinesReturning({ BTC: windowCandles(NOW, 100) });
      const { context } = makeContext({ getKlines, tradingMode });
      await backtestBlackSwan.riskSentinel.create()(context);
      expect(getKlines).toHaveBeenCalledWith(
        expect.objectContaining({
          endTime: NOW,
          interval: "1m",
          marketType,
          minutes: 65,
          symbol: "BTC_USDT",
        }),
      );
    }
  });

  it("escalates a BTC warning drop to WATCH and fetches breadth", async () => {
    const getKlines = klinesReturning({
      BTC: windowCandles(NOW, 95),
      SUI: windowCandles(NOW, 100),
    });
    const { context, state } = makeContext({ getKlines });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.summary).toMatch(/WATCH \(BTC_WARNING\)/);
    expect(state.blackSwanProtective).toBe(true);
    expect(patch?.symbols).toBe(2);
    expect(monitorSpy).not.toHaveBeenCalled();
  });

  it("escalates a BTC hard trigger to CRISIS without notifying", async () => {
    const getKlines = klinesReturning({
      BTC: windowCandles(NOW, 90),
      SUI: windowCandles(NOW, 100),
    });
    const { context, state } = makeContext({ getKlines });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.summary).toMatch(/CRISIS \(BTC_HARD_TRIGGER\)/);
    expect(state.blackSwanProtective).toBe(true);
    expect(mocks.central).not.toHaveBeenCalled();
  });

  it("confirms a systemic-breadth CRISIS when enough configured symbols crash", async () => {
    const getKlines = klinesReturning({
      ADA: windowCandles(NOW, 91),
      BTC: windowCandles(NOW, 95),
      DOGE: windowCandles(NOW, 100),
      ETH: windowCandles(NOW, 91),
      SUI: windowCandles(NOW, 91),
      XRP: windowCandles(NOW, 100),
    });
    const { context } = makeContext({
      getKlines,
      symbols: ["SUI", "ETH", "ADA", "DOGE", "XRP"],
    });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.summary).toMatch(/CRISIS \(SYSTEMIC_BREADTH\)/);
    expect(patch?.symbols).toBe(6);
  });

  it("excludes a failing breadth read from the valid-symbol count", async () => {
    const getKlines = vi.fn(async (params: any) => {
      const base = String(params.symbol)
        .replace(/_?USDT$/, "")
        .toUpperCase();
      if (base === "ETH") throw new Error("read failed");
      if (base === "BTC") return windowCandles(NOW, 95);
      return windowCandles(NOW, 91);
    });
    const { context } = makeContext({
      blackSwan: {
        enabled: true,
        breadthConfirmation: { minimumValidSymbols: 2 },
      },
      getKlines,
      symbols: ["SUI", "ETH"],
    });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.summary).toMatch(/WATCH \(BTC_WARNING\)/);
    expect(patch?.summary).not.toMatch(/SYSTEMIC_BREADTH/);
    expect(patch?.symbols).toBe(2);
    expect(mocks.central).not.toHaveBeenCalled();
  });

  it("excludes BTC and dedupes normalized symbols for breadth reads", async () => {
    const getKlines = klinesReturning({
      BTC: windowCandles(NOW, 95),
      ETH: windowCandles(NOW, 100),
      SUI: windowCandles(NOW, 100),
    });
    const { context } = makeContext({
      getKlines,
      symbols: ["BTC", "BTC_USDT", "SUI", "sui_usdt", "ETH"],
    });
    await backtestBlackSwan.riskSentinel.create()(context);

    expect(getKlines.mock.calls.map(([params]: any[]) => params.symbol)).toEqual(
      ["BTC_USDT", "SUI_USDT", "ETH_USDT"],
    );
  });

  it("ignores a crash that only exists in candles closed after simulated now", async () => {
    const future: Kline[] = [];
    for (let open = NOW + MINUTE_MS; open <= NOW + 65 * MINUTE_MS; open += MINUTE_MS) {
      future.push(candle(open, 10));
    }
    const getKlines = klinesReturning({ BTC: future });
    const { context, state } = makeContext({ getKlines });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.summary).toMatch(/WATCH \(DATA_STALE\)/);
    expect(patch?.summary).not.toMatch(/CRISIS/);
    expect(state.blackSwanProtective).toBe(true);
    expect(monitorSpy).not.toHaveBeenCalled();
  });

  it("ignores future crash candles mixed into a healthy closed window", async () => {
    const future: Kline[] = [];
    for (
      let open = NOW + MINUTE_MS;
      open <= NOW + 65 * MINUTE_MS;
      open += MINUTE_MS
    ) {
      future.push(candle(open, 10));
    }
    const getKlines = klinesReturning({
      BTC: [...windowCandles(NOW, 100), ...future],
    });
    const { context, state } = makeContext({ getKlines });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.summary).toMatch(/NORMAL \(HEALTHY\)/);
    expect(state.blackSwanProtective).toBe(false);
    expect(getKlines).toHaveBeenCalledTimes(1);
    expect(monitorSpy).not.toHaveBeenCalled();
    expect(mocks.central).not.toHaveBeenCalled();
  });

  it("fails closed to WATCH on missing, empty, stale, or failing BTC reads", async () => {
    const scenarios = [
      klinesReturning({}),
      klinesReturning({ BTC: [] }),
      klinesReturning({ BTC: windowCandles(NOW - 10 * MINUTE_MS, 100) }),
      vi.fn(async () => {
        throw new Error("dataset offline");
      }),
    ];
    for (const getKlines of scenarios) {
      const { context, state } = makeContext({ getKlines });
      const patch = await backtestBlackSwan.riskSentinel.create()(context);
      expect(patch?.summary).toMatch(/WATCH \(DATA_STALE\)/);
      expect(state.blackSwanProtective).toBe(true);
    }
  });

  it("keeps CRISIS through a stale tick instead of downgrading", async () => {
    const getKlines = klinesReturning({
      BTC: (endTime) => (endTime === NOW ? windowCandles(NOW, 90) : []),
    });
    const { context, state } = makeContext({ getKlines });
    const hook = backtestBlackSwan.riskSentinel.create();

    const first = await hook(context);
    expect(first?.summary).toMatch(/CRISIS/);

    state.currentTime += MINUTE_MS;
    const second = await hook(context);
    expect(second?.summary).toMatch(/CRISIS \(DATA_STALE\)/);
    expect(state.blackSwanProtective).toBe(true);
  });

  it("returns straight to NORMAL when data comes back healthy after an outage", async () => {
    // BOTH:BLACK_SWAN_DATA_OUTAGE
    const getKlines = klinesReturning({
      BTC: (endTime) => (endTime === NOW ? [] : windowCandles(endTime, 100)),
    });
    const { context, state } = makeContext({
      blackSwan: { enabled: true, recoveryCooldownMinutes: 60 },
      getKlines,
    });
    const hook = backtestBlackSwan.riskSentinel.create();

    const outage = await hook(context);
    expect(outage?.summary).toMatch(/WATCH \(DATA_STALE\)/);
    expect(state.blackSwanProtective).toBe(true);

    state.currentTime += 30 * MINUTE_MS;
    const back = await hook(context);
    expect(back?.summary).toMatch(/NORMAL \(HEALTHY\)/);
    expect(state.blackSwanProtective).toBe(false);
    expect(guard.allows(entryDecision(), context)).toBe(true);
  });

  it("keeps the cooldown when BTC crossed a warning level during the outage", async () => {
    // BOTH:BLACK_SWAN_DATA_OUTAGE
    const dipOpen = NOW + 10 * MINUTE_MS;
    const getKlines = klinesReturning({
      BTC: (endTime) =>
        endTime === NOW
          ? []
          : windowCandles(endTime, 100).map((kline) =>
              kline[0] >= dipOpen && kline[0] < dipOpen + 2 * MINUTE_MS
                ? candle(Number(kline[0]), 95)
                : kline,
            ),
    });
    const { context, state } = makeContext({ getKlines });
    const hook = backtestBlackSwan.riskSentinel.create();

    await hook(context);
    state.currentTime += 30 * MINUTE_MS;
    const back = await hook(context);
    // BTC reads healthy again now, but the dip was never evaluated.
    expect(back?.summary).toMatch(/RECOVERY \(COOLDOWN\)/);
    expect(state.blackSwanProtective).toBe(true);
  });

  it("keeps the cooldown when a warning came before the data went stale", async () => {
    // BOTH:BLACK_SWAN_DATA_OUTAGE
    const getKlines = klinesReturning({
      BTC: (endTime) =>
        endTime === NOW
          ? windowCandles(NOW, 95)
          : endTime === NOW + MINUTE_MS
            ? []
            : windowCandles(endTime, 100),
    });
    const { context, state } = makeContext({ getKlines });
    const hook = backtestBlackSwan.riskSentinel.create();

    expect((await hook(context))?.summary).toMatch(/WATCH \(BTC_WARNING\)/);
    state.currentTime += MINUTE_MS;
    expect((await hook(context))?.summary).toMatch(/WATCH \(DATA_STALE\)/);
    state.currentTime += 30 * MINUTE_MS;
    expect((await hook(context))?.summary).toMatch(/RECOVERY \(COOLDOWN\)/);
    expect(state.blackSwanProtective).toBe(true);
  });

  it("clears a seeded protective flag without candle reads when disabled", async () => {
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context, state } = makeContext({
      blackSwan: { enabled: false },
      getKlines,
    });
    state.blackSwanProtective = true;
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(state.blackSwanProtective).toBe(false);
    expect(getKlines).not.toHaveBeenCalled();
    expect(patch?.summary).toMatch(/NORMAL \(DISABLED\)/);
    expect(patch?.symbols).toBe(0);
  });

  it("vetoes entries and averaging through the real shared guard while protective", async () => {
    const getKlines = klinesReturning({
      BTC: (endTime) => windowCandles(endTime, endTime === NOW ? 100 : 90),
    });
    const { context, state } = makeContext({ getKlines });
    const hook = backtestBlackSwan.riskSentinel.create();

    await hook(context);
    expect(guard.allows(entryDecision(), context)).toBe(true);

    state.currentTime += MINUTE_MS;
    await hook(context);
    expect(state.blackSwanProtective).toBe(true);
    expect(guard.allows(entryDecision(), context)).toBe(false);
    expect(guard.allows(averagingDecision(), context)).toBe(false);
    expect(guard.allows(exitDecision(), context)).toBe(true);
  });

  it("recovers through RECOVERY to NORMAL after cooldown without manual ack", async () => {
    const getKlines = klinesReturning({
      BTC: (endTime) => windowCandles(endTime, endTime === NOW ? 90 : 100),
    });
    const { context, state } = makeContext({
      blackSwan: {
        enabled: true,
        recoveryCooldownMinutes: 60,
        requireManualLiveRecovery: true,
      },
      getKlines,
    });
    const hook = backtestBlackSwan.riskSentinel.create();

    const crisis = await hook(context);
    expect(crisis?.summary).toMatch(/CRISIS/);

    state.currentTime += MINUTE_MS;
    const recovering = await hook(context);
    expect(recovering?.summary).toMatch(/RECOVERY/);
    expect(state.blackSwanProtective).toBe(true);
    expect(guard.allows(entryDecision(), context)).toBe(false);

    state.currentTime += 60 * MINUTE_MS;
    const healed = await hook(context);
    expect(healed?.summary).toMatch(/NORMAL \(HEALTHY\)/);
    expect(state.blackSwanProtective).toBe(false);
    expect(mocks.central).not.toHaveBeenCalled();
  });

  it("writes the full detector state (status, reason, evidence) onto engine state", async () => {
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context, state } = makeContext({ getKlines });
    await backtestBlackSwan.riskSentinel.create()(context);

    const next = state.blackSwanStatus;
    expect(next?.status).toBe("CRISIS");
    expect(next?.reason).toBe("BTC_HARD_TRIGGER");
    expect(next?.t).toBe(NOW);
    expect(next?.evidence?.btc[5]).toBeDefined();
    expect(state.blackSwanProtective).toBe(true);
  });

  it("keeps cooldown progress across hook recreation on the same engine state", async () => {
    const getKlines = klinesReturning({
      BTC: (endTime) => windowCandles(endTime, endTime === NOW ? 90 : 100),
    });
    const { context, state } = makeContext({
      blackSwan: { enabled: true, recoveryCooldownMinutes: 60 },
      getKlines,
    });

    const crisis = await backtestBlackSwan.riskSentinel.create()(context);
    expect(crisis?.summary).toMatch(/CRISIS/);

    state.currentTime += MINUTE_MS;
    const recreated = await backtestBlackSwan.riskSentinel.create()(context);
    expect(recreated?.summary).toMatch(/RECOVERY/);
    expect(state.blackSwanProtective).toBe(true);

    state.currentTime += 60 * MINUTE_MS;
    const healed = await backtestBlackSwan.riskSentinel.create()(context);
    expect(healed?.summary).toMatch(/NORMAL \(HEALTHY\)/);
  });

  it("invokes onState with each evaluated next state after writing it", async () => {
    const getKlines = klinesReturning({
      BTC: (endTime) => windowCandles(endTime, endTime === NOW ? 90 : 100),
    });
    const { context, state } = makeContext({ getKlines });
    const seen: BlackSwanState[] = [];
    const hook = backtestBlackSwan.riskSentinel.create({
      onState: (next) => {
        expect(state.blackSwanStatus).toBe(next);
        seen.push(next);
      },
    });

    await hook(context);
    state.currentTime += MINUTE_MS;
    await hook(context);

    expect(seen.map((item) => item.status)).toEqual(["CRISIS", "RECOVERY"]);
    expect(seen.map((item) => item.t)).toEqual([NOW, NOW + MINUTE_MS]);
  });

  it("keeps detector state isolated between independently created hooks", async () => {
    const crashing = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const crisisContext = makeContext({ getKlines: crashing });
    const first = await backtestBlackSwan
      .riskSentinel.create()(crisisContext.context);
    expect(first?.summary).toMatch(/CRISIS/);

    const healthy = klinesReturning({ BTC: windowCandles(NOW, 100) });
    const { context, state } = makeContext({ getKlines: healthy });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);
    expect(patch?.summary).toMatch(/NORMAL/);
    expect(state.blackSwanProtective).toBe(false);
  });

  it("FREEZE_ONLY marks protection without touching positions", async () => {
    const position = createTestPosition({ account: "acc-1", symbol: "SUI" });
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context, state } = makeContext({
      blackSwan: { enabled: true, exitPolicy: "FREEZE_ONLY" },
      getKlines,
      positions: [position],
    });
    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.summary).toMatch(/CRISIS/);
    expect(state.blackSwanProtective).toBe(true);
    expect(monitorSpy).not.toHaveBeenCalled();
    expect(position.control?.forceExit).toBeUndefined();
    expect(patch?.reports).toBe(0);
  });

  it("CLOSE_ADVERSE selects only LONG legs on futures", async () => {
    const long = createTestPosition({
      account: "acc-1",
      direction: "LONG",
      symbol: "SUI",
    });
    const short = createTestPosition({
      account: "acc-1",
      direction: "SHORT",
      symbol: "SUI",
    });
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context } = makeContext({
      blackSwan: { enabled: true, exitPolicy: "CLOSE_ADVERSE" },
      getKlines,
      positions: [long, short],
    });
    await backtestBlackSwan.riskSentinel.create()(context);

    expect(monitorSpy).toHaveBeenCalledTimes(1);
    expect(monitorSpy).toHaveBeenCalledWith(expect.anything(), long);
    expect(long.control?.forceExit?.reason).toBe("BLACK_SWAN:BTC_HARD_TRIGGER");
    expect(short.control?.forceExit).toBeUndefined();
  });

  it("FLATTEN_ALL selects both directions on futures", async () => {
    const long = createTestPosition({ account: "acc-1", symbol: "SUI" });
    const short = createTestPosition({
      account: "acc-1",
      direction: "SHORT",
      symbol: "ETH",
    });
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context } = makeContext({
      blackSwan: { enabled: true, exitPolicy: "FLATTEN_ALL" },
      getKlines,
      positions: [long, short],
    });
    await backtestBlackSwan.riskSentinel.create()(context);

    expect(monitorSpy).toHaveBeenCalledTimes(2);
    expect(short.control?.forceExit?.reason).toBe("BLACK_SWAN:BTC_HARD_TRIGGER");
  });

  it("CLOSE_ADVERSE selects spot positions regardless of direction", async () => {
    const short = createTestPosition({
      account: "acc-1",
      direction: "SHORT",
      symbol: "SUI",
      tradingMode: TradingMode.SPOT,
    });
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context } = makeContext({
      blackSwan: { enabled: true, exitPolicy: "CLOSE_ADVERSE" },
      getKlines,
      positions: [short],
      tradingMode: "spot",
    });
    await backtestBlackSwan.riskSentinel.create()(context);

    expect(monitorSpy).toHaveBeenCalledTimes(1);
    expect(monitorSpy).toHaveBeenCalledWith(expect.anything(), short);
  });

  it("skips closed rows and still selects disabled accounts' open positions", async () => {
    const closed = createTestPosition({
      account: "acc-1",
      closed: { feeUsdt: 0, price: 9, reason: "TAKE_PROFIT", t: NOW },
      symbol: "SUI",
    });
    const disabledAccountPosition = createTestPosition({
      account: "acc-2",
      symbol: "ETH",
    });
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context } = makeContext({
      getKlines,
      positions: [closed, disabledAccountPosition],
    });
    await backtestBlackSwan.riskSentinel.create()(context);

    expect(monitorSpy).toHaveBeenCalledTimes(1);
    expect(monitorSpy).toHaveBeenCalledWith(
      expect.anything(),
      disabledAccountPosition,
    );
    expect(closed.control?.forceExit).toBeUndefined();
  });

  it("refreshes the 1m mark price before monitoring selected positions", async () => {
    const order: string[] = [];
    const updateMarkPrice = vi.fn(async (interval?: string) => {
      order.push(`mark:${interval}`);
    });
    monitorSpy.mockImplementation(async () => {
      order.push("monitor");
    });
    const position = createTestPosition({ account: "acc-1", symbol: "SUI" });
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context } = makeContext({
      getKlines,
      positions: [position],
      updateMarkPrice,
    });
    await backtestBlackSwan.riskSentinel.create()(context);

    expect(updateMarkPrice).toHaveBeenCalledWith("1m");
    expect(order).toEqual(["mark:1m", "monitor"]);
  });

  it("preserves existing control fields while stamping the BLACK_SWAN reason", async () => {
    const position = createTestPosition({ account: "acc-1", symbol: "SUI" });
    (position as { control?: Record<string, unknown> }).control = {
      keepMe: 1,
    };
    const getKlines = klinesReturning({ BTC: windowCandles(NOW, 90) });
    const { context } = makeContext({ getKlines, positions: [position] });
    await backtestBlackSwan.riskSentinel.create()(context);

    expect(position.control).toEqual({
      forceExit: { reason: "BLACK_SWAN:BTC_HARD_TRIGGER" },
      keepMe: 1,
    });
  });

  it("closes a crisis-selected position through the real monitoring pipeline", async () => {
    monitorSpy.mockImplementation(realMonitor);
    const position = createTestPosition({
      account: "acc-1",
      entryPrice: 10,
      marginUsdt: 10,
      notionalUsdt: 10,
      quantity: 1,
      symbol: "SUI",
    });
    const exited: unknown[] = [];
    const balance = {
      "acc-1": {
        available: 100,
        locked: 10,
        reserved: 0,
        safeHaven: 0,
        spendable: 100,
        startingBalance: 110,
        total: 110,
      },
    };
    const getKlines = klinesReturning({
      BTC: windowCandles(NOW, 90),
      SUI: windowCandles(NOW, 9),
    });
    const { adapter, context, state } = makeContext({
      balance,
      getKlines,
      positions: [position],
      realHelper: true,
    });
    adapter.onAction = vi.fn(async (decision: any, ctx: RuntimeContext) =>
      decision.type === "exit" ? tradingExit.execute(ctx, decision) : null,
    );
    adapter.onExit = vi.fn(async (closed: unknown) => {
      exited.push(closed);
    });
    state.config.runtime.autoExitEnabled = false;

    const patch = await backtestBlackSwan.riskSentinel.create()(context);

    expect(patch?.reports).toBe(1);
    expect(state.openPositions).toHaveLength(0);
    expect(exited).toHaveLength(1);
    const closed = exited[0] as {
      closed: { message: string; reason: string };
    };
    expect(closed.closed.reason).toBe("BLACK_SWAN_EXIT");
    expect(closed.closed.message).toContain("BLACK_SWAN:BTC_HARD_TRIGGER");
    expect(state.markPriceMap.SUI?.price).toBe(9);
    expect(balance["acc-1"].locked).toBe(0);
    expect(balance["acc-1"].available).toBeCloseTo(109);
    expect(mocks.central).not.toHaveBeenCalled();
  });
});

function configWith(blackSwanConfig?: unknown) {
  return {
    accounts: [{ enabled: true, slug: "acc-1", trading: {} }],
    management: {
      blackSwan: blackSwanConfig,
      exchangeType: "binance",
      symbols: ["SUI"],
      tradingMode: "spot",
    },
    runtime: {
      autoEntryEnabled: true,
      autoExitEnabled: true,
      blackSwanStageIntervalMinutes: 1,
      captureEntryStageIntervalMinutes: 5,
      runnerEnabled: true,
      standardMonitoringStageIntervalMinutes: 5,
    },
  } as never;
}

async function runBacktest(params: Record<string, unknown>) {
  const startTime = DATASET_START + VPOINT_WARMUP_MS;
  const endTime = startTime + 10 * MINUTE_MS;
  mocks.prepareDataset.mockResolvedValue({
    endTime,
    getKlines: vi.fn(async () => []),
    startTime: DATASET_START,
    symbols: ["BTC", "SUI"],
  });
  return precisionBacktest({
    config: configWith(params.blackSwan),
    range: "6month",
    upToDateDecisionBacktest: false,
    upToDateKlines: false,
    ...params,
  } as never);
}

describe("precisionBacktest risk-sentinel wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.engines.length = 0;
  });

  it("supplies the sentinel hook on an enabled normal run and the scheduler honors its interval", async () => {
    await runBacktest({ blackSwan: { enabled: true } });

    const { adapter, state } = mocks.engines.at(-1)!;
    expect(typeof adapter.onRiskSentinel).toBe("function");

    const state2 = state as RuntimeEngineState;
    state2.currentTime = 10 * MINUTE_MS;
    expect(schedule.getNextTime(state2, adapter)).toBe(11 * MINUTE_MS);
    expect(schedule.getNextTime(state2)).toBe(15 * MINUTE_MS);
  });

  it("omits the sentinel hook on a disabled normal run", async () => {
    await runBacktest({ blackSwan: { enabled: false } });
    await runBacktest({ blackSwan: undefined });

    expect(mocks.engines[0].adapter.onRiskSentinel).toBeUndefined();
    expect(mocks.engines[1].adapter.onRiskSentinel).toBeUndefined();
  });

  it("keeps the seeded protective flag without a hook on precision-checker runs", async () => {
    const startTime = DATASET_START + VPOINT_WARMUP_MS;
    const endTime = startTime + 10 * MINUTE_MS;
    mocks.prepareDataset.mockResolvedValue({
      endTime,
      getKlines: vi.fn(async () => []),
      startTime: DATASET_START,
      symbols: ["BTC", "SUI"],
    });

    await precisionBacktest({
      config: configWith({ enabled: true }),
      endTime,
      initialState: {
        balance: {},
        blackSwanProtective: true,
        openPositions: [],
        vPointsMap: {},
      },
      mode: "precision-checker",
      range: "custom",
      startTime,
      upToDateDecisionBacktest: false,
      upToDateKlines: false,
    } as never);

    const { adapter, state } = mocks.engines.at(-1)!;
    expect(adapter.onRiskSentinel).toBeUndefined();
    expect(state.blackSwanProtective).toBe(true);
  });

  it("hydrates the full captured Black Swan state on precision-checker runs", async () => {
    const startTime = DATASET_START + VPOINT_WARMUP_MS;
    const endTime = startTime + 10 * MINUTE_MS;
    mocks.prepareDataset.mockResolvedValue({
      endTime,
      getKlines: vi.fn(async () => []),
      startTime: DATASET_START,
      symbols: ["BTC", "SUI"],
    });

    const captured = {
      reason: "BTC_HARD_TRIGGER",
      since: startTime - MINUTE_MS,
      status: "CRISIS",
      t: startTime - MINUTE_MS,
    };
    const result = await precisionBacktest({
      config: configWith({ enabled: true }),
      endTime,
      initialState: {
        balance: {},
        blackSwanProtective: false,
        blackSwanStatus: captured,
        openPositions: [],
        vPointsMap: {},
      },
      mode: "precision-checker",
      range: "custom",
      startTime,
      upToDateDecisionBacktest: false,
      upToDateKlines: false,
    } as never);

    const { state } = mocks.engines.at(-1)!;
    expect(state.blackSwanProtective).toBe(true);
    expect(state.blackSwanStatus).toEqual(captured);
    expect(state.blackSwanStatus).not.toBe(captured);
    expect(
      (result as { blackSwanTimeline?: unknown }).blackSwanTimeline,
    ).toBeUndefined();
  });

  it("ignores an injected initialState on normal runs", async () => {
    const result = await runBacktest({
      blackSwan: { enabled: false },
      initialState: {
        balance: {},
        blackSwanProtective: true,
        blackSwanStatus: {
          reason: "BTC_HARD_TRIGGER",
          since: 1,
          status: "CRISIS",
          t: 1,
        },
        openPositions: [],
        vPointsMap: {},
      },
    });

    const { adapter, state } = mocks.engines.at(-1)!;
    expect(adapter.onRiskSentinel).toBeUndefined();
    expect(state.blackSwanProtective).toBeFalsy();
    expect(state.blackSwanStatus).toBeUndefined();
    expect(result.blackSwanTimeline).toEqual({
      enabled: false,
      endTime: DATASET_START + VPOINT_WARMUP_MS + 10 * MINUTE_MS,
      segments: [],
      startTime: DATASET_START + VPOINT_WARMUP_MS,
    });
  });

  it("records the status timeline through the real sentinel hook", async () => {
    const result = await runBacktest({
      blackSwan: { enabled: true, recoveryCooldownMinutes: 1 },
    });
    const { adapter, state } = mocks.engines.at(-1)!;
    const typedState = state as RuntimeEngineState;
    const context = {
      adapter,
      helper: {
        market: { updateMarkPrice: vi.fn(async () => undefined) },
      },
      state: typedState,
    } as unknown as RuntimeContext;

    const startTime = DATASET_START + VPOINT_WARMUP_MS;
    const closes = new Map<number, number>([
      [startTime, 100],
      [startTime + MINUTE_MS, 95],
      [startTime + 2 * MINUTE_MS, 90],
      [startTime + 3 * MINUTE_MS, 100],
      [startTime + 4 * MINUTE_MS, 100],
      [startTime + 5 * MINUTE_MS, 100],
    ]);
    adapter.market.getKlines = vi.fn(async ({ endTime }: any) =>
      windowCandles(endTime, closes.get(endTime) ?? 100),
    );

    for (const t of [...closes.keys()]) {
      typedState.currentTime = t;
      await adapter.onRiskSentinel!(context);
    }

    expect(result.blackSwanTimeline).toEqual({
      enabled: true,
      endTime: startTime + 10 * MINUTE_MS,
      segments: [
        { reason: "HEALTHY", status: "NORMAL", t: startTime },
        { reason: "BTC_WARNING", status: "WATCH", t: startTime + MINUTE_MS },
        {
          reason: "BTC_HARD_TRIGGER",
          status: "CRISIS",
          t: startTime + 2 * MINUTE_MS,
        },
        {
          reason: "COOLDOWN",
          status: "RECOVERY",
          t: startTime + 3 * MINUTE_MS,
        },
        { reason: "HEALTHY", status: "NORMAL", t: startTime + 4 * MINUTE_MS },
      ],
      startTime,
    });
    expect(mocks.central).not.toHaveBeenCalled();
  });

  it("does not fabricate a NORMAL segment before the first evaluation", async () => {
    const result = await runBacktest({
      blackSwan: { enabled: true },
    });
    const { adapter, state } = mocks.engines.at(-1)!;
    const typedState = state as RuntimeEngineState;
    const context = {
      adapter,
      state: typedState,
    } as unknown as RuntimeContext;
    const startTime = DATASET_START + VPOINT_WARMUP_MS;

    expect(result.blackSwanTimeline?.segments).toEqual([]);

    adapter.market.getKlines = vi.fn(async ({ endTime }: any) =>
      windowCandles(endTime, 95),
    );
    typedState.currentTime = startTime + 2 * MINUTE_MS;
    await adapter.onRiskSentinel!(context);

    expect(result.blackSwanTimeline?.segments).toEqual([
      {
        reason: "BTC_WARNING",
        status: "WATCH",
        t: startTime + 2 * MINUTE_MS,
      },
    ]);
  });

  it("carries the timeline on the chunked result as well", async () => {
    const dir = `/tmp/backtest-black-swan-chunked-${process.pid}`;
    try {
      const result = await runBacktest({
        artifacts: { dir },
        blackSwan: { enabled: true },
      });

      expect(result.blackSwanTimeline).toEqual({
        enabled: true,
        endTime: DATASET_START + VPOINT_WARMUP_MS + 10 * MINUTE_MS,
        segments: [],
        startTime: DATASET_START + VPOINT_WARMUP_MS,
      });
      expect("parts" in result).toBe(true);
    } finally {
      await fs.remove(dir);
    }
  });
});

const OCT11_CANDLES = oct11Fixture.candles as unknown as Record<string, Kline[]>;
const OCT11_LEGACY_PRESET = {
  enabled: true,
  btcHardTrigger: {
    fifteenMinuteDrawdownPct: 10,
    fiveMinuteDrawdownPct: 8,
    sixtyMinuteDrawdownPct: 14,
  },
  btcWarning: { fifteenMinuteDrawdownPct: 6, fiveMinuteDrawdownPct: 4 },
  breadthConfirmation: {
    affectedSymbolsPct: 50,
    altDrawdownPct: 8,
    minimumValidSymbols: 5,
    windowMinutes: 5,
  },
};

function oct11Context(blackSwanConfig: unknown) {
  const getKlines = vi.fn(async (params: any) => {
    const base = String(params.symbol)
      .replace(/_?USDT$/, "")
      .toUpperCase();
    return (OCT11_CANDLES[base] ?? []).filter(
      (kline) => Number(kline[6]) <= Number(params.endTime),
    );
  });
  return makeContext({
    blackSwan: blackSwanConfig,
    getKlines,
    symbols: oct11Fixture.symbols,
  });
}

describe("oct11 historical replay", () => {
  let monitorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    monitorSpy = vi
      .spyOn(monitoring.position, "monitor")
      .mockImplementation(async () => undefined);
  });

  afterEach(() => {
    monitorSpy.mockRestore();
  });

  it("legacy preset holds NORMAL at 04:16, warns at 04:17, hard-crashes at 04:20", async () => {
    const evaluateSpy = vi.spyOn(blackSwan.detector, "evaluate");
    const { context, state } = oct11Context(OCT11_LEGACY_PRESET);
    const hook = backtestBlackSwan.riskSentinel.create();

    const patches = [];
    for (const tick of oct11Fixture.ticks) {
      state.currentTime = tick;
      patches.push(await hook(context));
    }

    expect(patches[2]?.summary).toMatch(/NORMAL/);
    expect(patches[3]?.summary).toMatch(/WATCH \(BTC_WARNING\)/);
    expect(patches[4]?.summary).toMatch(/CRISIS \(BTC_HARD_TRIGGER\)/);

    const watchState = evaluateSpy.mock.results[7]
      ?.value as BlackSwanState;
    expect(watchState.status).toBe("WATCH");
    expect(watchState.evidence?.breadth?.valid).toBe(3);
    expect(watchState.evidence?.breadth?.affected).toBe(3);
  });

  it("new defaults reach SYSTEMIC_BREADTH CRISIS at 04:16", async () => {
    const evaluateSpy = vi.spyOn(blackSwan.detector, "evaluate");
    const { context, state } = oct11Context({ enabled: true });
    const hook = backtestBlackSwan.riskSentinel.create();

    const patches = [];
    for (const tick of oct11Fixture.ticks.slice(0, 3)) {
      state.currentTime = tick;
      patches.push(await hook(context));
    }

    expect(patches[2]?.summary).toMatch(/CRISIS \(SYSTEMIC_BREADTH\)/);
    const crisisState = evaluateSpy.mock.results.at(-1)
      ?.value as BlackSwanState;
    expect(crisisState.evidence?.breadth?.valid).toBe(3);
    expect(state.blackSwanProtective).toBe(true);
    expect(mocks.central).not.toHaveBeenCalled();
  });
});
