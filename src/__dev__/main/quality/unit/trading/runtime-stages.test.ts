import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MINUTE_MS = 60_000;
const NOW = Date.UTC(2026, 8, 3, 10, 4);

const mocks = vi.hoisted(() => ({
  appendError: vi.fn(async () => undefined),
  central: vi.fn(async () => true),
  monitor: vi.fn(async () => undefined),
  monitorNotifRun: vi.fn(async () => undefined),
  readCombined: vi.fn(async () => []),
  readRange: vi.fn(async (_params?: any) => [] as any[]),
  statusByMode: {} as Record<string, any>,
  upsert: vi.fn(async () => undefined),
}));

vi.mock("@/lib/system/notification", () => ({
  monitorNotif: { run: mocks.monitorNotifRun },
  systemNotif: { central: mocks.central },
}));

vi.mock("@/lib/system/logging", () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  systemLog: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/lib/precision/monitoring", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/lib/precision/monitoring")
  >();
  return {
    ...actual,
    default: {
      ...actual.default,
      position: { monitor: mocks.monitor },
    },
  };
});

vi.mock("@/lib/system/storage", () => ({
  runtimeBalanceSnapshots: {
    readCombined: mocks.readCombined,
    upsert: mocks.upsert,
  },
  runtimeLogs: {
    appendError: mocks.appendError,
  },
  runtimeStorage: {
    catalog: { load: vi.fn(async () => null) },
    history: { readRange: mocks.readRange },
    status: {
      load: vi.fn(async (mode: string) => mocks.statusByMode[mode] ?? {}),
      update: vi.fn(async (mode: string, mutate: any) => {
        const current = { ...(mocks.statusByMode[mode] ?? {}) };
        const next = mutate(current) ?? current;
        mocks.statusByMode[mode] = next;
        return next;
      }),
    },
  },
}));

import { TradingMode } from "@/lib/exchange";
import { RuntimeEngine } from "@/lib/precision";
import schedule from "@/lib/precision/monitoring/schedule";
import type {
  RuntimeContext,
  RuntimeEngineAdapter,
  RuntimeEngineState,
} from "@/lib/precision/types";
import runtimeSelfTest from "@/lib/precision/utils/on-start-test";
import productionStages from "@/lib/production/stages";
import productionFactory from "@/lib/production/factory";
import { ProductionRuntime } from "@/lib/production/runtime";
import featureStrategy from "@/lib/strategies/default_with_features_gate";
import systemLog from "@/lib/system/logging";
import { DEFAULT_BLACK_SWAN_CONFIG } from "@/lib/system/trading/black-swan";

function candle(openTime: number, close: number) {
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

function crashCandles(latestCloseTime: number) {
  const candles: never[] = [];
  const latestOpen = latestCloseTime - MINUTE_MS + 1;
  for (let open = latestOpen - 64 * MINUTE_MS; open < latestOpen; open += MINUTE_MS) {
    candles.push(candle(open, open >= latestOpen - 2 * MINUTE_MS ? 90 : 100));
  }
  return candles;
}

function createState(
  overrides: Partial<RuntimeEngineState> = {},
): RuntimeEngineState {
  return {
    balance: {},
    config: {
      accounts: [],
      management: {
        exchangeType: "binance",
        symbols: [],
        tradingMode: "spot",
      },
      runtime: {
        autoEntryDailyPnlLimitUSDT: -50,
        autoEntryEnabled: true,
        autoExitEnabled: true,
        blackSwanStageIntervalMinutes: 1,
        captureEntryStageIntervalMinutes: 1,
        entrySignalBypass: false,
        managementStageIntervalMinutes: 1,
        pnlHistoryBucketMinutes: 5,
        runnerEnabled: true,
        speedupStageIntervalMinutes: 1,
        standardMonitoringStageIntervalMinutes: 1,
      },
    },
    currentTime: 2 * MINUTE_MS,
    markPriceMap: {},
    mode: "sandbox",
    openPositions: [],
    vPointsMap: {},
    ...overrides,
  } as unknown as RuntimeEngineState;
}

function createAdapter(
  state: RuntimeEngineState,
  overrides: Partial<RuntimeEngineAdapter> = {},
): RuntimeEngineAdapter {
  let clockTime = state.currentTime;
  let finishedCalls = 0;
  return {
    clock: {
      advanceTo(time) {
        clockTime = time;
      },
      finished() {
        finishedCalls += 1;
        return finishedCalls > 1;
      },
      now() {
        return clockTime;
      },
    },
    exchange: {
      getFeeRate: () => 0,
      getRoundTripFeeRate: () => 0,
    },
    market: {
      getKlines: async () => [candle(0, 1.5)],
    },
    onAction: async () => null,
    onExit: async () => undefined,
    onNotif: () => true,
    ...overrides,
  };
}

describe("RuntimeEngine environment stages", () => {
  // BOTH:ENTRY_CAPTURE_HOOK — the same ordering holds in every environment.
  it.each(["backtest", "sandbox", "live"] as const)(
    "observes fresh features before discovery, without firing at startup (%s)",
    async (mode) => {
      const state = createState({ mode });
      const order: string[] = [];
      let refreshCount = 0;
      const adapter = createAdapter(state, {
        onFeatureUpdate: async (context) => {
          refreshCount += 1;
          context.state.features = { coins: {}, shared: { refresh: refreshCount } };
          order.push(`refresh:${refreshCount}`);
        },
        onEntryCapture: async (context) => {
          expect(context.state.features?.shared.refresh).toBe(2);
          expect(context.state.currentTime).toBe(state.currentTime);
          order.push("capture");
        },
      });
      await new RuntimeEngine(state, adapter, {
        name: "both",
        decisions: { entry: { find: async () => { order.push("find"); return []; } } },
      }).start();
      expect(order).toEqual(["refresh:1", "refresh:2", "capture", "find"]);
    },
  );

  it("dispatches sentinel and management hooks in stage order with stats", async () => {
    const state = createState();
    const order: string[] = [];
    const stageStats: Array<{ stage: string; stats: any }> = [];
    const cycles: any[] = [];

    const adapter = createAdapter(state, {
      onCycleComplete: async (stats) => {
        cycles.push(stats);
      },
      onManagement: async () => {
        order.push("management");
        return { summary: "management done" };
      },
      onRiskSentinel: async () => {
        order.push("risk-sentinel");
        return { summary: "sentinel done", symbols: 7 };
      },
      onStageStats: async (stage, stats) => {
        stageStats.push({ stage, stats });
      },
    });

    const engine = new RuntimeEngine(state, adapter);
    await engine.start();

    // speedup is skipped without speedup positions; the rest run in
    // RUNTIME_STAGE_ORDER.
    expect(order).toEqual(["risk-sentinel", "management"]);
    expect(stageStats.map((item) => item.stage)).toEqual([
      "risk-sentinel",
      "standard-monitoring",
      "management",
      "capture-entry",
    ]);

    const sentinel = stageStats.find(
      (item) => item.stage === "risk-sentinel",
    )?.stats;
    expect(sentinel?.summary).toBe("sentinel done");
    expect(sentinel?.symbols).toBe(7);

    const management = stageStats.find(
      (item) => item.stage === "management",
    )?.stats;
    expect(management?.summary).toBe("management done");

    expect(cycles).toHaveLength(1);
    expect(cycles[0].performance.sections).toHaveLength(4);
    expect(cycles[0].summary).toMatch(/4 stage\(s\) completed/);
  });

  it("keeps the engine alive when a stage body throws", async () => {
    const state = createState();
    const stageStats: Array<{ stage: string; stats: any }> = [];
    const cycles: any[] = [];

    const adapter = createAdapter(state, {
      onCycleComplete: async (stats) => {
        cycles.push(stats);
      },
      onManagement: async () => {
        throw new Error("management exploded");
      },
      onStageStats: async (stage, stats) => {
        stageStats.push({ stage, stats });
      },
    });

    const engine = new RuntimeEngine(state, adapter);
    await engine.start();

    // The failing stage recorded a failed pass instead of aborting the loop,
    // and the stages after it still ran.
    expect(stageStats.map((item) => item.stage)).toEqual([
      "standard-monitoring",
      "management",
      "capture-entry",
    ]);
    const management = stageStats.find(
      (item) => item.stage === "management",
    )?.stats;
    expect(management?.summary).toMatch(
      /management pass failed: management exploded/,
    );
    expect(mocks.appendError).toHaveBeenCalledWith(
      expect.objectContaining({ source: "runtime.stage.management" }),
    );
    expect(cycles).toHaveLength(1);
  });

  it("survives a cycle-level failure and keeps scheduling", async () => {
    const state = createState();
    let finishedCalls = 0;
    let advanceCalls = 0;
    const stageStats: string[] = [];
    const adapter = createAdapter(state, {
      clock: {
        advanceTo(time) {
          advanceCalls += 1;
          if (advanceCalls === 1) {
            throw new Error("advance exploded");
          }
          state.currentTime = time;
        },
        finished() {
          finishedCalls += 1;
          return finishedCalls > 2;
        },
        now() {
          return state.currentTime;
        },
      },
      onStageStats: async (stage) => {
        stageStats.push(stage);
      },
    });

    const engine = new RuntimeEngine(state, adapter);
    await engine.start();

    expect(advanceCalls).toBe(2);
    expect(mocks.appendError).toHaveBeenCalledWith(
      expect.objectContaining({ source: "runtime.cycle" }),
    );
    // The second iteration ran normally after the failed first one.
    expect(stageStats).toContain("standard-monitoring");
  });

  it("probes the live feed at boot, warms up via REST once, then stages stream", async () => {
    vi.clearAllMocks();
    const T0 = Date.UTC(2026, 8, 24, 10, 4); // 10:04 — mid 5m candle
    const OPEN_0955 = T0 - 9 * MINUTE_MS;
    const OPEN_1000 = T0 - 4 * MINUTE_MS;

    const kline5m = (openTime: number, close: number) =>
      [
        openTime,
        String(close),
        String(close),
        String(close),
        String(close),
        "1",
        openTime + 5 * MINUTE_MS - 1,
      ] as never;

    const state = createState({ currentTime: T0 });
    state.config.management.symbols = ["SUI"];
    state.config.management.tradingMode = TradingMode.FUTURES;
    state.config.runtime.standardMonitoringStageIntervalMinutes = 5;
    // A longer capture cadence keeps the entry stage out of this pass.
    state.config.runtime.captureEntryStageIntervalMinutes = 10;

    // Fake feed: marks are live from the start; the closedKlines buffer is
    // still warming at probe time ([]), cannot reach the warmup lookback
    // (undefined → one REST backfill), then serves the stage's next candle.
    const closedKlines = vi.fn(
      (_symbol: string, _interval: string, since: number) => {
        if (since === OPEN_1000) return [kline5m(OPEN_1000, 1.02)];
        if (since < OPEN_0955) return undefined;
        return [];
      },
    );
    const live = {
      closedKlines,
      markPrice: vi.fn((symbol: string) => ({
        lastUpdated: T0,
        price: symbol === "BTC" ? 84_000 : 1.02,
      })),
      track: vi.fn(),
    };
    const getKlines = vi.fn(async () => [kline5m(OPEN_0955, 1.01)]);

    const adapter = createAdapter(state, {
      market: { getKlines, live },
    });

    const engine = new RuntimeEngine(state, adapter);
    await engine.start();

    // The startup checklist stays pending — a feed that has not delivered
    // a closed 5m candle yet is warming, not healthy and not failed.
    const logs = vi
      .mocked(systemLog.info)
      .mock.calls.flat()
      .join("\n");
    expect(logs).toContain("adapter.market.live.markPrice [success]");
    expect(logs).toContain("adapter.market.live.closedKlines [pending]");

    // Live marks fill markPriceMap — REST was never needed for prices.
    expect(state.markPriceMap.SUI?.price).toBe(1.02);
    expect(state.markPriceMap.BTC?.price).toBe(84_000);

    // After the REST warmup (closed 9:55 candle), the 10:05 stage asks the
    // feed for exactly the next aligned candle — no REST call for it.
    expect(closedKlines).toHaveBeenCalledWith("SUI", "5m", OPEN_1000);
    // getKlines ran only for the startup probe plus the warmup backfill —
    // once per tracked symbol each, never during the stage pass.
    expect(getKlines).toHaveBeenCalledTimes(4);
    expect(
      getKlines.mock.calls.some(
        ([params]: any[]) => params?.startTime === OPEN_1000,
      ),
    ).toBe(false);

    // No stage or startup failure was recorded.
    expect(
      mocks.appendError.mock.calls.every(
        ([arg]: any[]) =>
          !String(arg?.source ?? "").startsWith("runtime.stage.") &&
          arg?.source !== "runtime.startup.market-data",
      ),
    ).toBe(true);
  });

  it("includes environment-stage boundaries in getNextTime only when the hooks exist", () => {
    const state = createState({
      currentTime: 10 * MINUTE_MS,
    });
    // Intervals: sentinel 1m, management 2m, monitoring/capture 5m.
    state.config.runtime.managementStageIntervalMinutes = 2;
    state.config.runtime.standardMonitoringStageIntervalMinutes = 5;
    state.config.runtime.captureEntryStageIntervalMinutes = 5;

    expect(schedule.getNextTime(state)).toBe(15 * MINUTE_MS);
    expect(
      schedule.getNextTime(state, {
        onManagement: async () => undefined,
      }),
    ).toBe(12 * MINUTE_MS);
    expect(
      schedule.getNextTime(state, {
        onRiskSentinel: async () => undefined,
      }),
    ).toBe(11 * MINUTE_MS);
  });
});

// BOTH:STRATEGY_LIFECYCLE — the shared engine owns startup and cleanup in all modes.
describe("RuntimeEngine strategy lifecycle", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  // PROD:MANUAL_STRATEGY_LIFECYCLE — cold and disabled-runner diagnostic engines also own prepared weights.
  it.each(["sandbox", "live"] as const)(
    "warms and releases the strategy for one-shot manual tasks, including task errors (%s)",
    async (mode) => {
      // Spy on the strategy itself so this holds whichever feature-gate version it uses.
      const warmup = vi.spyOn(featureStrategy, "warmup");
      const dispose = vi.spyOn(featureStrategy, "dispose");
      for (const retained of [false, true]) {
        warmup.mockClear();
        dispose.mockClear();
        const state = createState({ mode });
        state.config.management.strategy = "default_with_features_gate";
        state.config.runtime.runnerEnabled = false;
        const adapter = createAdapter(state);
        const factory = { createState: () => state, createAdapter: () => adapter };
        vi.spyOn(productionFactory, "create").mockReturnValue(factory);
        const runtime = new ProductionRuntime();
        const contexts: RuntimeContext[] = [];
        try {
          if (retained) await runtime.start(factory);
          expect(warmup).not.toHaveBeenCalled();
          const result = await runtime.runManual(async (context) => {
            contexts.push(context);
            expect(warmup).toHaveBeenCalledTimes(1);
            expect(dispose).not.toHaveBeenCalled();
            return 42;
          });
          expect(result).toBe(42);
          expect(warmup.mock.calls[0][0].helper).toBe(contexts[0].helper);
          expect(dispose).toHaveBeenCalledTimes(1);
          expect(dispose.mock.calls[0][0].helper).toBe(contexts[0].helper);

          const error = new Error("operator failed");
          await expect(runtime.runManual(async (context) => {
            contexts.push(context);
            expect(warmup).toHaveBeenCalledTimes(2);
            throw error;
          })).rejects.toBe(error);
          expect(dispose).toHaveBeenCalledTimes(2);
          expect(contexts[0].helper).not.toBe(contexts[1].helper);
        } finally { runtime.stop(); }
      }
    },
  );

  it.each(["backtest", "sandbox", "live"] as const)(
    "awaits strategy warmup before market initialization and decisions (%s)",
    async (mode) => {
      const state = createState({ mode });
      const order: string[] = [];
      let release!: () => void;
      const pending = new Promise<void>((resolve) => { release = resolve; });
      const probe = vi.spyOn(runtimeSelfTest, "marketData").mockImplementation(async () => { order.push("market"); });
      const adapter = createAdapter(state, {
        onFeatureUpdate: async () => { order.push("features"); },
      });
      const warmup = vi.fn(async (context: RuntimeContext) => {
        expect(context.state).toBe(state);
        expect(context.adapter).toBe(adapter);
        order.push("warmup");
        await pending;
        order.push("warmed");
      });
      const dispose = vi.fn(async (context: RuntimeContext) => {
        expect(context.state).toBe(state);
        expect(engine.isReady()).toBe(false);
        order.push("dispose");
        await Promise.resolve();
        order.push("disposed");
      });
      const engine = new RuntimeEngine(state, adapter, {
        name: "default_with_features_gate",
        preflight: async () => { order.push("preflight"); },
        warmup,
        dispose,
        decisions: { entry: { find: async () => { order.push("decision"); return []; } } },
      });
      const started = engine.start();
      await vi.waitFor(() => expect(warmup).toHaveBeenCalledTimes(1));
      expect(engine.isReady()).toBe(false);
      expect(probe).not.toHaveBeenCalled();
      release();
      await started;
      expect(order.slice(0, 4)).toEqual(["preflight", "warmup", "warmed", "market"]);
      expect(order.indexOf("features")).toBeLessThan(order.indexOf("decision"));
      expect(order.slice(-2)).toEqual(["dispose", "disposed"]);
      expect(warmup).toHaveBeenCalledTimes(1);
      expect(dispose).toHaveBeenCalledTimes(1);
      expect(engine.isProcessing()).toBe(false);
    },
  );

  it.each(["backtest", "sandbox", "live"] as const)(
    "cleans resources on preflight, strategy/market warmup failure, and abort (%s)",
    async (mode) => {
      for (const phase of ["preflight", "warmup", "market", "abort"] as const) {
        const state = createState({ mode });
        const error = new Error(phase);
        if (phase === "abort") error.name = "AbortError";
        const dispose = vi.fn(async () => undefined);
        const adapter = createAdapter(state);
        if (phase === "abort") adapter.clock.finished = () => { throw error; };
        const warmup = vi.fn(async () => { if (phase === "warmup") throw error; });
        const engine = new RuntimeEngine(state, adapter, {
          name: "default_with_features_gate", warmup, dispose,
          preflight: async () => { if (phase === "preflight") throw error; },
        });
        if (phase === "market") vi.spyOn(engine.helper.market, "updateMarkPrice").mockRejectedValue(error);
        await expect(engine.start()).rejects.toBe(error);
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(warmup).toHaveBeenCalledTimes(phase === "preflight" ? 0 : 1);
        expect(engine.isReady()).toBe(false);
        expect(engine.isProcessing()).toBe(false);
      }
    },
  );

  it.each(["backtest", "sandbox", "live"] as const)(
    "skips all strategy lifecycle hooks when the runner is disabled (%s)",
    async (mode) => {
      const state = createState({ mode });
      state.config.runtime.runnerEnabled = false;
      const preflight = vi.fn();
      const warmup = vi.fn();
      const dispose = vi.fn();
      await new RuntimeEngine(state, createAdapter(state), {
        name: "default_with_features_gate", preflight, warmup, dispose,
      }).start();
      expect(preflight).not.toHaveBeenCalled();
      expect(warmup).not.toHaveBeenCalled();
      expect(dispose).not.toHaveBeenCalled();
    },
  );

  it("waits for queued operator work before disposing resources", async () => {
    const state = createState();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const order: string[] = [];
    const dispose = vi.fn(() => { order.push("dispose"); });
    const adapter = createAdapter(state);
    const engine = new RuntimeEngine(state, adapter, { name: "default_with_features_gate", dispose });
    adapter.clock.finished = () => {
      void engine.runExclusive(async () => { order.push("operator"); await pending; order.push("finished"); });
      return true;
    };
    const started = engine.start();
    await vi.waitFor(() => expect(order).toEqual(["operator"]));
    expect(dispose).not.toHaveBeenCalled();
    release();
    await started;
    expect(order).toEqual(["operator", "finished", "dispose"]);
  });

  it("surfaces disposal failure on completion and preserves an earlier startup/abort error", async () => {
    for (const original of [undefined, new Error("startup failed"), Object.assign(new Error("stopped"), { name: "AbortError" })]) {
      const state = createState();
      const cleanup = new Error("dispose failed");
      const adapter = createAdapter(state);
      adapter.clock.finished = () => true;
      const engine = new RuntimeEngine(state, adapter, {
        name: "default_with_features_gate",
        warmup: () => { if (original) throw original; },
        dispose: async () => { throw cleanup; },
      });
      await expect(engine.start()).rejects.toBe(original ?? cleanup);
      expect(engine.isReady()).toBe(false);
      expect(engine.isProcessing()).toBe(false);
      if (original) expect(systemLog.error).toHaveBeenCalledWith("[Precision Runtime] strategy disposal failed", cleanup);
    }
  });
});

describe("productionStages.riskSentinel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.statusByMode = {};
    mocks.readRange.mockResolvedValue([]);
    mocks.readCombined.mockResolvedValue([]);
  });

  function contextWith(position?: any): RuntimeContext {
    return {
      adapter: {
        market: {
          getKlines: vi.fn(async ({ symbol }: any) =>
            symbol === "BTC_USDT" || symbol === "SUI_USDT"
              ? crashCandles(NOW)
              : [],
          ),
        },
      },
      helper: {} as RuntimeContext["helper"],
      state: {
        config: {
          accounts: [{ enabled: true, slug: "acc-1" }],
          management: {
            blackSwan: { ...DEFAULT_BLACK_SWAN_CONFIG, enabled: true },
            exchangeType: "binance",
            symbols: ["SUI"],
            tradingMode: "futures",
          },
          runtime: {
            notification: {
              email: { enabled: false, types: [] },
              telegram: {
                enabled: true,
                types: [{ id: "NOTIF_BLACK_SWAN_ACTION" }],
              },
            },
          },
        },
        currentTime: NOW,
        mode: "live",
        openPositions: position ? [position] : [],
      },
    } as unknown as RuntimeContext;
  }

  it("persists the CRISIS state, marks emergency exits, and notifies", async () => {
    const position = {
      account: "acc-1",
      control: {},
      direction: "LONG",
      symbol: "SUI_USDT",
    };
    const patch = await productionStages.riskSentinel(contextWith(position));

    const next = mocks.statusByMode.live?.blackSwan;
    expect(next?.status).toBe("CRISIS");
    expect(next?.reason).toBe("BTC_HARD_TRIGGER");

    // PROD:BLACK_SWAN_EMERGENCY_EXIT
    expect((position.control as any).forceExit?.reason).toBe(
      "BLACK_SWAN:BTC_HARD_TRIGGER",
    );
    expect(mocks.monitor).toHaveBeenCalledWith(
      expect.objectContaining({ state: expect.anything() }),
      position,
    );

    expect(mocks.central).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "telegram",
        key: "NOTIF_BLACK_SWAN_ACTION",
      }),
    );
    expect(patch?.summary).toMatch(/CRISIS/);
  });

  it("keeps positions untouched when protection is inactive", async () => {
    const context = contextWith();
    (context.adapter.market.getKlines as any).mockImplementation(
      async ({ symbol }: any) => {
        if (symbol === "BTC_USDT") {
          return crashCandles(NOW).map((kline: any) => [
            kline[0],
            kline[1],
            kline[2],
            kline[3],
            "100",
            kline[5],
            kline[6],
          ]);
        }
        return [];
      },
    );
    const patch = await productionStages.riskSentinel(context);

    expect(mocks.statusByMode.live?.blackSwan?.status).toBe("NORMAL");
    expect(mocks.monitor).not.toHaveBeenCalled();
    expect(mocks.central).not.toHaveBeenCalled();
    expect(patch?.summary).toMatch(/NORMAL/);
  });

  it("returns to NORMAL without cooldown or acknowledgement when data comes back after an outage", async () => {
    // BOTH:BLACK_SWAN_DATA_OUTAGE — live, with manual recovery required.
    const context = contextWith();
    let online = false;
    (context.adapter.market.getKlines as any).mockImplementation(async () => {
      if (!online) throw new Error("network down");
      return Array.from({ length: 65 }, (_, index) =>
        candle(context.state.currentTime - (65 - index) * MINUTE_MS, 100),
      );
    });

    await productionStages.riskSentinel(context);
    expect(mocks.statusByMode.live?.blackSwan).toMatchObject({
      outage: true,
      reason: "DATA_STALE",
      status: "WATCH",
    });
    expect(context.state.blackSwanProtective).toBe(true);

    online = true;
    context.state.currentTime += 48 * MINUTE_MS;
    await productionStages.riskSentinel(context);

    const next = mocks.statusByMode.live?.blackSwan;
    expect(next).toMatchObject({ reason: "HEALTHY", status: "NORMAL" });
    expect(next?.outage).toBeUndefined();
    expect(context.state.blackSwanProtective).toBe(false);
    expect(mocks.monitor).not.toHaveBeenCalled();
  });

  it("uses streamed BTC and breadth candles after the initial history load", async () => {
    // PROD:BLACK_SWAN_SHARED_EVIDENCE
    const context = contextWith();
    const historical = Array.from({ length: 65 }, (_, index) =>
      candle(NOW - (65 - index) * MINUTE_MS, index >= 63 ? 90 : 100),
    );
    const getKlines = vi.fn(async () => historical);
    let streamed = false;
    const track = vi.fn();
    const closedKlines = vi.fn(() =>
      streamed ? [candle(NOW, 90)] : undefined,
    );
    context.adapter.market.getKlines = getKlines;
    context.adapter.market.live = {
      track,
      closedKlines,
      markPrice: vi.fn(),
    };

    await productionStages.riskSentinel(context);
    expect(getKlines).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenCalledWith(["BTC"], "1m");
    expect(track).toHaveBeenCalledWith(["SUI"], "1m");

    streamed = true;
    context.state.currentTime += MINUTE_MS;
    await productionStages.riskSentinel(context);

    expect(getKlines).toHaveBeenCalledTimes(2);
    expect(closedKlines).toHaveBeenCalledWith("BTC", "1m", NOW);
    expect(closedKlines).toHaveBeenCalledWith("SUI", "1m", NOW);
    expect(mocks.statusByMode.live?.blackSwan?.status).toBe("CRISIS");
  });

  it("waits through the minute boundary for the websocket close event", async () => {
    // PROD:BLACK_SWAN_SHARED_EVIDENCE
    const context = contextWith();
    const historical = Array.from({ length: 65 }, (_, index) =>
      candle(NOW - (65 - index) * MINUTE_MS, index >= 63 ? 90 : 100),
    );
    const getKlines = vi.fn(async () => historical);
    let bootstrapped = false;
    context.adapter.market.getKlines = getKlines;
    context.adapter.market.live = {
      track: vi.fn(),
      closedKlines: vi.fn(() => bootstrapped ? [] : undefined),
      markPrice: vi.fn(),
    };

    await productionStages.riskSentinel(context);
    bootstrapped = true;
    context.state.currentTime += MINUTE_MS;
    await productionStages.riskSentinel(context);

    expect(getKlines).toHaveBeenCalledTimes(2);
    expect(mocks.statusByMode.live?.blackSwan?.status).toBe("CRISIS");
  });

  it("reloads the Black Swan window when the stream has a gap", async () => {
    // PROD:BLACK_SWAN_SHARED_EVIDENCE
    const context = contextWith();
    const getKlines = vi.fn(async () =>
      Array.from({ length: 65 }, (_, index) =>
        candle(
          context.state.currentTime - (65 - index) * MINUTE_MS,
          index >= 63 ? 90 : 100,
        ),
      ),
    );
    context.adapter.market.getKlines = getKlines;
    context.adapter.market.live = {
      track: vi.fn(),
      closedKlines: vi.fn(() => undefined),
      markPrice: vi.fn(),
    };

    await productionStages.riskSentinel(context);
    context.state.currentTime += MINUTE_MS;
    await productionStages.riskSentinel(context);

    expect(getKlines).toHaveBeenCalledTimes(4);
  });

  it("mirrors the full persisted next state onto the engine state", async () => {
    const context = contextWith();
    await productionStages.riskSentinel(context);

    const persisted = mocks.statusByMode.live?.blackSwan;
    expect(persisted?.status).toBe("CRISIS");
    expect(context.state.blackSwanStatus).toEqual(persisted);
    expect(context.state.blackSwanProtective).toBe(true);
    expect(mocks.statusByMode.sandbox).toBeUndefined();
  });

  it("records the first transition at the evaluation time, not .since", async () => {
    mocks.statusByMode.live = {
      blackSwan: {
        reason: "HEALTHY",
        since: NOW - 3_600_000,
        status: "NORMAL",
        t: NOW - 3_600_000,
      },
      dailyPnlLimitState: { d: "2026-09-03", usdt: -10 },
    };
    await productionStages.riskSentinel(contextWith());

    const timeline = mocks.statusByMode.live?.blackSwanTimeline;
    expect(timeline).toEqual({
      enabled: true,
      endTime: NOW,
      segments: [
        {
          enabled: true,
          reason: "BTC_HARD_TRIGGER",
          status: "CRISIS",
          t: NOW,
        },
      ],
      startTime: NOW,
    });
    expect(mocks.statusByMode.live?.dailyPnlLimitState).toEqual({
      d: "2026-09-03",
      usdt: -10,
    });
  });

  it("extends endTime on repeated same-status evaluations without new segments", async () => {
    const context = contextWith();
    await productionStages.riskSentinel(context);

    context.state.currentTime += MINUTE_MS;
    (context.adapter.market.getKlines as any).mockResolvedValue([]);
    await productionStages.riskSentinel(context);

    const timeline = mocks.statusByMode.live?.blackSwanTimeline;
    expect(timeline?.segments).toEqual([
      { enabled: true, reason: "BTC_HARD_TRIGGER", status: "CRISIS", t: NOW },
    ]);
    expect(timeline?.endTime).toBe(NOW + MINUTE_MS);
  });

  it("appends a segment on status change and keeps it across restarts", async () => {
    const context = contextWith();
    await productionStages.riskSentinel(context);

    context.state.currentTime += MINUTE_MS;
    (context.adapter.market.getKlines as any).mockImplementation(
      async ({ symbol }: any) =>
        symbol === "BTC_USDT"
          ? crashCandles(NOW + MINUTE_MS).map((kline: any) => [
              kline[0],
              kline[1],
              kline[2],
              kline[3],
              "100",
              kline[5],
              kline[6],
            ])
          : [],
    );
    await productionStages.riskSentinel(context);

    const timeline = mocks.statusByMode.live?.blackSwanTimeline;
    expect(timeline?.segments).toEqual([
      { enabled: true, reason: "BTC_HARD_TRIGGER", status: "CRISIS", t: NOW },
      {
        enabled: true,
        reason: "COOLDOWN",
        status: "RECOVERY",
        t: NOW + MINUTE_MS,
      },
    ]);
    expect(timeline?.endTime).toBe(NOW + MINUTE_MS);
  });

  it("records a distinct disabled band when protection toggles off", async () => {
    mocks.statusByMode.live = {
      blackSwanTimeline: {
        enabled: true,
        endTime: NOW - MINUTE_MS,
        segments: [{ enabled: true, status: "NORMAL", t: NOW - MINUTE_MS }],
        startTime: NOW - MINUTE_MS,
      },
    };
    const context = contextWith();
    context.state.config.management.blackSwan = {
      ...DEFAULT_BLACK_SWAN_CONFIG,
      enabled: false,
    };
    await productionStages.riskSentinel(context);

    const timeline = mocks.statusByMode.live?.blackSwanTimeline;
    expect(timeline?.segments).toEqual([
      { enabled: true, status: "NORMAL", t: NOW - MINUTE_MS },
      { enabled: false, reason: "DISABLED", status: "NORMAL", t: NOW },
    ]);
    expect(timeline?.enabled).toBe(false);
    expect(timeline?.endTime).toBe(NOW);
    expect(mocks.statusByMode.live?.blackSwan?.reason).toBe("DISABLED");
  });

  it("replaces a same-tick transition instead of adding a zero-width segment", async () => {
    mocks.statusByMode.live = {
      blackSwanTimeline: {
        enabled: true,
        endTime: NOW,
        segments: [{ enabled: true, status: "NORMAL", t: NOW }],
        startTime: NOW,
      },
    };
    await productionStages.riskSentinel(contextWith());

    const timeline = mocks.statusByMode.live?.blackSwanTimeline;
    expect(timeline?.segments).toEqual([
      { enabled: true, reason: "BTC_HARD_TRIGGER", status: "CRISIS", t: NOW },
    ]);
    expect(timeline?.endTime).toBe(NOW);
  });

  it("ignores an out-of-order evaluation timestamp", async () => {
    mocks.statusByMode.live = {
      blackSwanTimeline: {
        enabled: true,
        endTime: NOW,
        segments: [{ enabled: true, status: "WATCH", t: NOW }],
        startTime: NOW,
      },
    };
    const context = contextWith();
    context.state.currentTime = NOW - MINUTE_MS;
    await productionStages.riskSentinel(context);

    const timeline = mocks.statusByMode.live?.blackSwanTimeline;
    expect(timeline?.segments).toEqual([
      { enabled: true, status: "WATCH", t: NOW },
    ]);
    expect(timeline?.endTime).toBe(NOW);
  });

  it("respects a persisted manual acknowledgement on live recovery", async () => {
    const recovering = {
      acknowledgedAt: NOW - MINUTE_MS,
      reason: "MANUAL_ACK_REQUIRED",
      recoverySince: NOW - 2 * MINUTE_MS,
      since: NOW - 10 * MINUTE_MS,
      status: "RECOVERY",
      t: NOW - MINUTE_MS,
    };
    mocks.statusByMode.live = { blackSwan: recovering };
    const context = contextWith();
    context.state.config.management.blackSwan = {
      ...DEFAULT_BLACK_SWAN_CONFIG,
      enabled: true,
      recoveryCooldownMinutes: 1,
      requireManualLiveRecovery: true,
    };
    (context.adapter.market.getKlines as any).mockImplementation(
      async ({ symbol }: any) =>
        symbol === "BTC_USDT"
          ? crashCandles(NOW).map((kline: any) => [
              kline[0],
              kline[1],
              kline[2],
              kline[3],
              "100",
              kline[5],
              kline[6],
            ])
          : [],
    );
    await productionStages.riskSentinel(context);

    expect(mocks.statusByMode.live?.blackSwan?.status).toBe("NORMAL");
    expect(context.state.blackSwanProtective).toBe(false);

    vi.clearAllMocks();
    mocks.statusByMode = {
      live: { blackSwan: { ...recovering, acknowledgedAt: undefined } },
    };
    const unacknowledged = contextWith();
    unacknowledged.state.config.management.blackSwan = {
      ...DEFAULT_BLACK_SWAN_CONFIG,
      enabled: true,
      recoveryCooldownMinutes: 1,
      requireManualLiveRecovery: true,
    };
    (unacknowledged.adapter.market.getKlines as any).mockImplementation(
      async ({ symbol }: any) =>
        symbol === "BTC_USDT"
          ? crashCandles(NOW).map((kline: any) => [
              kline[0],
              kline[1],
              kline[2],
              kline[3],
              "100",
              kline[5],
              kline[6],
            ])
          : [],
    );
    await productionStages.riskSentinel(unacknowledged);
    expect(mocks.statusByMode.live?.blackSwan?.status).toBe("RECOVERY");
    expect(mocks.statusByMode.live?.blackSwan?.reason).toBe(
      "MANUAL_ACK_REQUIRED",
    );
    expect(unacknowledged.state.blackSwanProtective).toBe(true);
  });
});

describe("productionStages.management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.central.mockResolvedValue(true);
    mocks.statusByMode = {};
    mocks.readRange.mockResolvedValue([]);
    mocks.readCombined.mockResolvedValue([]);
  });

  function contextWith(): RuntimeContext {
    return {
      adapter: { market: { getKlines: vi.fn() } },
      helper: {} as RuntimeContext["helper"],
      state: {
        balance: {
          "acc-1": {
            available: 500,
            locked: 0,
            reserved: 0,
            safeHaven: 0,
            spendable: 500,
            startingBalance: 100,
            total: 500,
          },
        },
        config: {
          accounts: [
            { enabled: true, slug: "acc-1" },
            { enabled: false, slug: "acc-2" },
          ],
          management: { exchangeType: "binance", symbols: [], tradingMode: "spot" },
          runtime: {
            autoEntryDailyPnlLimitUSDT: -50,
            notification: {
              email: { enabled: false, types: [] },
              telegram: {
                enabled: true,
                types: [
                  { id: "NOTIF_DAILY_PNL_LIMIT" },
                  { id: "NOTIF_DAILY_PERFORMANCE" },
                ],
              },
            },
          },
        },
        currentTime: NOW,
        mode: "sandbox",
        openPositions: [],
      },
    } as unknown as RuntimeContext;
  }

  it("snapshots balances, persists the daily-PnL stop, and notifies once", async () => {
    // The evaluation combines live+sandbox history; rows live in live only.
    mocks.readRange.mockImplementation(async ({ mode }: any) =>
      mode === "live"
        ? ([
            {
              account: "acc-1",
              closed: { t: NOW - MINUTE_MS },
              opened: { t: NOW - 2 * MINUTE_MS },
              pnl: { netPct: -6, netUsdt: -60 },
            },
          ] as any)
        : [],
    );

    const patch = await productionStages.management(contextWith());
    const status = mocks.statusByMode.sandbox;

    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledWith({
      account: "acc-1",
      mode: "sandbox",
      timestamp: NOW,
      total: 500,
    });

    // PROD:DAILY_PNL_ENTRY_LIMIT
    expect(status?.dailyPnlLimitState?.usdt).toBe(-60);
    expect(mocks.central).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "telegram",
        key: "NOTIF_DAILY_PNL_LIMIT",
        // PROD:NOTIF_DAILY_PNL_LIMIT — sandbox subjects carry the prefix.
        title: expect.stringMatching(/^\[SANDBOX\] /),
      }),
    );
    expect(status?.dailyPnlLimitNotified?.telegram?.b).toBe(true);

    // Completed-day performance report marks the channel for that UTC day.
    expect(mocks.central).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "telegram",
        key: "NOTIF_DAILY_PERFORMANCE",
      }),
    );
    expect(status?.dailyPerformanceNotified?.telegram).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Post-exit notification monitors run inside the management stage.
    expect(mocks.monitorNotifRun).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "sandbox" }),
    );

    expect(patch?.summary).toMatch(/entry stop reached/);
  });

  it("does not mark the channel when delivery fails", async () => {
    mocks.readRange.mockImplementation(async ({ mode }: any) =>
      mode === "live"
        ? ([
            {
              account: "acc-1",
              closed: { t: NOW - MINUTE_MS },
              opened: { t: NOW - 2 * MINUTE_MS },
              pnl: { netPct: -6, netUsdt: -60 },
            },
          ] as any)
        : [],
    );
    mocks.central.mockResolvedValue(false);

    await productionStages.management(contextWith());
    const status = mocks.statusByMode.sandbox;

    // A failed delivery stays unmarked so the next pass retries the send.
    expect(status?.dailyPnlLimitNotified?.telegram).toBeUndefined();
    expect(status?.dailyPerformanceNotified?.telegram).toBeUndefined();
  });

  it("does not notify when the daily-PnL stop is not reached", async () => {
    mocks.readRange.mockImplementation(async ({ mode }: any) =>
      mode === "live"
        ? ([
            {
              account: "acc-1",
              closed: { t: NOW - MINUTE_MS },
              opened: { t: NOW - 2 * MINUTE_MS },
              pnl: { netPct: 1, netUsdt: 10 },
            },
          ] as any)
        : [],
    );

    await productionStages.management(contextWith());
    const status = mocks.statusByMode.sandbox;

    expect(status?.dailyPnlLimitState?.usdt).toBe(10);
    expect(
      mocks.central.mock.calls.filter(
        (call: any[]) => call[0]?.key === "NOTIF_DAILY_PNL_LIMIT",
      ),
    ).toHaveLength(0);
  });
});

describe("runtime error reporting by mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.statusByMode = {};
  });

  it.each(["sandbox", "live"] as const)(
    "still notifies NOTIF_ERROR when a stage throws in %s",
    async (mode) => {
      const state = createState({ mode });
      const adapter = createAdapter(state, {
        onRiskSentinel: async () => {
          throw new Error("sentinel exploded");
        },
      });

      await new RuntimeEngine(state, adapter).start();

      expect(mocks.appendError).toHaveBeenCalledWith(
        expect.objectContaining({ source: "runtime.stage.risk-sentinel" }),
      );
      expect(mocks.central).toHaveBeenCalledWith(
        expect.objectContaining({ key: "NOTIF_ERROR" }),
      );
    },
  );

  it("appends a thrown backtest stage error without notifying", async () => {
    const state = createState({ mode: "backtest" });
    const adapter = createAdapter(state, {
      onRiskSentinel: async () => {
        throw new Error("sentinel exploded");
      },
    });

    await new RuntimeEngine(state, adapter).start();

    expect(mocks.appendError).toHaveBeenCalledWith(
      expect.objectContaining({ source: "runtime.stage.risk-sentinel" }),
    );
    expect(mocks.central).not.toHaveBeenCalled();
  });

  it("appends a backtest startup-probe failure without notifying", async () => {
    const state = createState({ mode: "backtest" });
    let calls = 0;
    const adapter = createAdapter(state, {
      market: {
        getKlines: vi.fn(async () => {
          if (calls++ === 0) throw new Error("offline");
          return [candle(0, 1.5)];
        }),
      },
    });

    await new RuntimeEngine(state, adapter).start();

    expect(mocks.appendError).toHaveBeenCalledWith(
      expect.objectContaining({ source: "runtime.startup.market-data" }),
    );
    expect(mocks.central).not.toHaveBeenCalled();
  });
});
