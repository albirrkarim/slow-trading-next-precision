import { RuntimeEngine } from "@/lib/precision";
import runtimeErrors from "@/lib/precision/utils/errors";
import type {
  RuntimeContext,
  RuntimeEngineAdapter,
  RuntimeEngineState,
} from "@/lib/precision/types";
import { systemLog } from "@/lib/system/logging";
import { runtimeStages } from "@/lib/system/runtime";
import runtimeAccounts from "@/lib/system/runtime/accounts";
import {
  runtimeAccountState,
  runtimeLogs,
  runtimeStorage,
} from "@/lib/system/storage";
import strategies from "@/lib/strategies";
import coinManagement from "./coin-management";
import factoryModule from "./factory";
import type { ProductionRuntimeFactory } from "./types";

const MINUTE_MS = 60_000;
const READY_WAIT_MS = 100;
const READY_WAIT_ATTEMPTS = 100;
const RESTART_BASE_MS = 30_000;
const RESTART_MAX_MS = 5 * 60_000;
/** Crashes after this uptime count as a healthy engine that hit a fault. */
const HEALTHY_RUN_MS = 10 * 60_000;
/** Poll cadence for the out-of-queue coin-management pass. */
const COIN_MANAGEMENT_TICK_MS = 30_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Builds an engine with the configured strategy module plugged in. */
async function createEngine(
  state: RuntimeEngineState,
  adapter: RuntimeEngineAdapter,
): Promise<RuntimeEngine> {
  const strategy = await strategies.resolve(
    state.config.management.strategy,
  );
  return new RuntimeEngine(state, adapter, strategy);
}

/** PROD:MANUAL_STRATEGY_LIFECYCLE — prepares and releases a one-shot engine's strategy resources. */
async function runOneShot<T>(
  engine: RuntimeEngine,
  task: (context: RuntimeContext) => Promise<T>,
): Promise<T> {
  return engine.runExclusive(async (context) => {
    let failure: { error: unknown } | undefined;
    let result: T | undefined;
    try {
      await context.strategy?.warmup?.(context);
      result = await task(context);
    } catch (error) {
      failure = { error };
    } finally {
      try {
        await context.strategy?.dispose?.(context);
      } catch (error) {
        if (failure) systemLog.error("[Precision Runtime] one-shot strategy disposal failed", error);
        else failure = { error };
      }
    }
    if (failure) throw failure.error;
    return result as T;
  });
}

/** Owns one process-level production engine lifecycle and its shutdown signal. */
class ProductionRuntime {
  private controller?: AbortController;
  private factory?: ProductionRuntimeFactory;
  private runPromise?: Promise<void>;
  private state?: RuntimeEngineState;
  private engine?: RuntimeEngine;
  private adapter?: RuntimeEngineAdapter;
  private restartTimer?: ReturnType<typeof setTimeout>;
  private restartAttempts = 0;
  private startedAt = 0;
  private coinManagementTimer?: ReturnType<typeof setInterval>;
  private coinManagementRunning = false;
  private lastCoinManagementBoundary = -1;

  /** Starts the engine once; repeated calls share the same in-flight run. */
  start(factory: ProductionRuntimeFactory): Promise<void> {
    if (this.runPromise) return this.runPromise;

    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;

    const controller = new AbortController();
    this.controller = controller;
    this.factory = factory;
    this.startedAt = Date.now();

    this.runPromise = (async () => {
      const state = await factory.createState();
      this.state = state;
      const adapter = await factory.createAdapter({
        signal: controller.signal,
        state,
      });
      if (controller.signal.aborted) return;
      this.adapter = adapter;
      this.startCoinManagementLoop();

      try {
        const engine = await createEngine(state, adapter);
        this.engine = engine;
        await engine.start();
      } catch (error) {
        if (!runtimeErrors.isAbort(error)) throw error;
      }
    })().finally(() => {
      this.engine = undefined;
      this.adapter = undefined;
      this.controller = undefined;
      this.runPromise = undefined;
    });

    // Supervisor: an unexpected exit (bootstrap fault or a failure that
    // escaped the stage guards) is recorded, then schedules a restart with
    // capped backoff. A stop() abort or a clean clock finish never restarts.
    this.runPromise.catch(async (error) => {
      if (controller.signal.aborted || runtimeErrors.isAbort(error)) return;
      await runtimeLogs
        ?.appendError?.({ source: "runtime.engine", error })
        ?.catch(() => undefined);
      // An engine that stayed up long enough gets a fresh backoff budget.
      if (Date.now() - this.startedAt > HEALTHY_RUN_MS) {
        this.restartAttempts = 0;
      }
      this.scheduleRestart();
    });

    return this.runPromise;
  }

  /** Schedules the next engine restart with exponential backoff. */
  private scheduleRestart() {
    if (this.restartTimer || !this.factory) return;
    const delayMs = Math.min(
      RESTART_BASE_MS * 2 ** this.restartAttempts,
      RESTART_MAX_MS,
    );
    this.restartAttempts += 1;
    systemLog.error(
      `[Precision Runtime] scheduling engine restart in ${Math.round(
        delayMs / 1000,
      )}s (attempt ${this.restartAttempts})`,
    );
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      const factory = this.factory;
      if (factory) void this.start(factory);
    }, delayMs);
  }

  /**
   * Arms the coin auto-removal pass on the independently configured
   * management cadence. Its data evaluation runs outside the engine's
   * serialized stage queue; only the short commit enters `runExclusive`.
   */
  private startCoinManagementLoop() {
    if (this.coinManagementTimer) return;
    this.coinManagementTimer = setInterval(() => {
      void this.tickCoinManagement().catch(async (error) => {
        systemLog.error(
          "[Precision Runtime] coin-management pass failed",
          error,
        );
        await runtimeLogs
          .appendError({
            source: "management-cycle.auto-remove",
            error,
          })
          .catch(() => undefined);
      });
    }, COIN_MANAGEMENT_TICK_MS);
    this.coinManagementTimer.unref?.();
  }

  /** Runs the auto-removal pass once per management boundary while live. */
  private async tickCoinManagement() {
    if (this.coinManagementRunning) return;
    const engine = this.engine;
    const adapter = this.adapter;
    if (!engine?.isReady() || !adapter) return;

    const catalog = await runtimeStorage.catalog
      .load()
      .catch(() => undefined);
    const runtimeConfig = catalog?.config.runtime;
    if (!catalog || !runtimeConfig?.runnerEnabled) return;

    const intervalMinutes = runtimeStages.interval.getMinutes(
      runtimeConfig,
      "management",
    );
    const now = Date.now();
    if (Math.floor(now / MINUTE_MS) % intervalMinutes !== 0) return;
    const boundary = Math.floor(now / (intervalMinutes * MINUTE_MS));
    if (boundary === this.lastCoinManagementBoundary) return;
    this.lastCoinManagementBoundary = boundary;

    this.coinManagementRunning = true;
    try {
      await coinManagement.run({
        getKlines: (params) => adapter.market.getKlines(params),
        runExclusive: (task) => engine.runExclusive(task),
      });
    } finally {
      this.coinManagementRunning = false;
    }
  }

  /** Stops the current production engine and lets its clock exit cleanly. */
  stop(): void {
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    this.restartAttempts = 0;
    clearInterval(this.coinManagementTimer);
    this.coinManagementTimer = undefined;
    this.lastCoinManagementBoundary = -1;
    this.controller?.abort();
  }

  /** Reports whether a production engine is currently running. */
  isRunning(): boolean {
    return this.runPromise !== undefined;
  }

  /** Reports the managed engine's lifecycle flags and the restart supervisor. */
  status(): {
    processing: boolean;
    ready: boolean;
    restartPending: boolean;
    running: boolean;
  } {
    return {
      processing: this.engine?.isProcessing() ?? false,
      ready: this.engine?.isReady() ?? false,
      restartPending: this.restartTimer !== undefined,
      running: this.isRunning(),
    };
  }

  /** Returns the mutable state owned by the currently loaded runtime. */
  getState(): RuntimeEngineState | undefined {
    return this.state;
  }

  /**
   * Applies a sandbox account reset to the in-memory engine state, serialized
   * with trading stages. Without this, the next `persistAccount`/`persistStrategy`
   * flush would write the still-open in-memory positions, balance, and strategy
   * records back over the wiped files. Skipped until a state exists — the
   * reset files are already authoritative for the next `createState`.
   */
  async resetSandboxAccount(accountSlug: string): Promise<void> {
    const slug = runtimeAccounts.slug.normalize(accountSlug);
    if (!slug || !this.state) return;
    await this.runManual(async (context) => {
      // A live-mode engine never holds the wiped sandbox positions.
      if (context.state.mode !== "sandbox") return;
      for (
        let index = context.state.openPositions.length - 1;
        index >= 0;
        index -= 1
      ) {
        if (context.state.openPositions[index]?.account === slug) {
          context.state.openPositions.splice(index, 1);
        }
      }
      const memory = await runtimeStorage.account.load({
        accountSlug: slug,
        mode: "sandbox",
      });
      context.state.balance[slug] = runtimeAccountState.buildBalance({
        balance: memory.balance,
        positions: [],
      });
      context.state.strategy = runtimeStorage.strategy.purgeAccountRecords(
        context.state.strategy,
        slug,
      );
    });
  }

  /**
   * Applies a saved dashboard config to the active engine state. Every
   * per-pass reader sees the new values on the next stage: all of
   * `config.runtime`, `config.management` (symbols, thresholds, black-swan),
   * and per-account `trading`/`enabled`/display fields. Construction-bound
   * fields — `management.strategy` (module resolved at `createEngine`),
   * `tradingMode`/`exchangeType` (exchange clients, kline stream market),
   * credentials, and account membership — keep the boot-time value and only
   * apply on restart, so the saved slug never mismatches the running module.
   * The one exception is the execution mode: a save that switches sandbox
   * and live restarts the engine at once (`restartInSavedMode`).
   */
  async refreshConfig(): Promise<void> {
    // Nothing to sync until a state exists — a fresh `createState` reads the
    // catalog anyway, whether it is mid-boot or a cold first start.
    if (!this.runPromise && !this.state) return;

    // PROD:MODE_SWITCH_RUNTIME_RESTART — the mode decides which positions and
    // balances are loaded and whether orders reach the exchange, so it cannot
    // be swapped inside a running engine.
    const savedMode = (await runtimeStorage.catalog.load()).mode;
    if (this.state?.mode && savedMode && this.state.mode !== savedMode) {
      await this.restartInSavedMode();
      return;
    }

    const apply = async (state: RuntimeEngineState) => {
      const saved = (await runtimeStorage.catalog.load()).config;
      state.config.runtime = structuredClone(saved.runtime);
      state.config.management = {
        ...structuredClone(saved.management),
        exchangeType: state.config.management.exchangeType,
        strategy: state.config.management.strategy,
        tradingMode: state.config.management.tradingMode,
      };
      const savedBySlug = new Map(
        saved.accounts.map((account) => [account.slug, account]),
      );
      for (const account of state.config.accounts) {
        const savedAccount = savedBySlug.get(account.slug);
        if (!savedAccount) continue;
        account.enabled = savedAccount.enabled;
        account.trading = structuredClone(savedAccount.trading);
        account.name = savedAccount.name;
        account.description = savedAccount.description;
      }
    };

    // PROD:CONFIG_SAVE_RUNTIME_REFRESH — serialize the swap with trading
    // stages while live; a dead engine's retained state is safe to mutate
    // directly because no stage is running against it.
    if (this.runPromise) {
      await this.runManual((context) => apply(context.state));
    } else if (this.state) {
      await apply(this.state);
    }

    // The stage loop only exists inside a live run — an engine that booted
    // with the runner off never entered it, so enabling the runner needs a
    // fresh start() (which also reloads everything else from the catalog).
    if (
      !this.runPromise &&
      this.factory &&
      this.state?.config.runtime.runnerEnabled
    ) {
      void this.start(this.factory).catch((error) =>
        systemLog.error("[Precision Runtime] config-save restart failed", error),
      );
    }
  }

  /**
   * PROD:MODE_SWITCH_RUNTIME_RESTART — stops the engine and starts it again
   * from the saved catalog, so it runs in the saved mode with that mode's
   * positions and balances. The stop waits for the stage in progress: an
   * order is never cut off halfway. Resolves once the new state is loaded.
   */
  private async restartInSavedMode(): Promise<void> {
    const factory = this.factory;
    const running = this.runPromise;
    systemLog.warn("[Precision Runtime] execution mode changed: restarting the engine");
    if (running && this.engine?.isReady()) {
      await this.engine.runExclusive(async () => this.stop());
    } else {
      this.stop();
    }
    await running?.catch(() => undefined);
    // The retained state belongs to the old mode: nothing may run on it again.
    this.state = undefined;
    if (!factory) return;

    void this.start(factory).catch((error) =>
      systemLog.error("[Precision Runtime] mode-switch restart failed", error),
    );
    // start() loads the state first; wait for it so the caller's next read
    // (and a manual pass right after the save) sees the new mode.
    for (let attempt = 0; attempt < READY_WAIT_ATTEMPTS && this.runPromise && !this.state; attempt += 1) {
      await sleep(READY_WAIT_MS);
    }
  }

  /** Applies saved account trading settings to the active engine state. */
  async refreshAccountTrading(): Promise<void> {
    // PROD:ACCOUNT_TRADING_SAVE_RUNTIME_REFRESH — serialize the update with
    // trading stages so decisions and diagnostics use the same saved bounds.
    await this.runManual(async (context) => {
      const savedAccounts = await runtimeStorage.catalog.accounts.list();
      const savedBySlug = new Map(
        savedAccounts.map((account) => [account.slug, account]),
      );
      for (const account of context.state.config.accounts) {
        const saved = savedBySlug.get(account.slug);
        if (saved) account.trading = structuredClone(saved.trading);
      }
    });
  }

  /**
   * Runs an operator-initiated task serialized with the engine's scheduled
   * stages. When the live engine is unavailable — runner disabled or never
   * started — the task still executes on a one-shot engine over the persisted
   * state so manual entry/exit/run always reach the exchange.
   */
  async runManual<T>(
    task: (context: RuntimeContext) => Promise<T>,
    options?: { overrideRunnerGate?: boolean },
  ): Promise<T> {
    // Wait briefly while start() finishes bootstrapping so the manual pass
    // joins the live engine instead of building a second state writer.
    for (
      let attempt = 0;
      attempt < READY_WAIT_ATTEMPTS &&
      this.runPromise &&
      !this.engine?.isReady();
      attempt += 1
    ) {
      await sleep(READY_WAIT_MS);
    }

    if (this.engine?.isReady()) {
      return this.engine.runExclusive(task);
    }

    if (this.factory && this.state) {
      // The engine stopped after loading state (e.g. runnerEnabled is off):
      // the operator's explicit pass overrides the runner gate only.
      if (options?.overrideRunnerGate) {
        this.state.config.runtime.runnerEnabled = true;
      }
      const adapter = await this.factory.createAdapter({
        signal: new AbortController().signal,
        state: this.state,
      });
      const engine = await createEngine(this.state, adapter);
      return runOneShot(engine, task);
    }

    const factory = factoryModule.create();
    const state = await factory.createState();
    if (options?.overrideRunnerGate) {
      state.config.runtime.runnerEnabled = true;
    }
    const adapter = await factory.createAdapter({
      signal: new AbortController().signal,
      state,
    });
    const engine = await createEngine(state, adapter);
    return runOneShot(engine, task);
  }

  /**
   * Synchronously clones the live engine state for a precision test case.
   * The checks and the clone cannot interleave with a trading stage.
   */
  captureState(): RuntimeEngineState {
    if (!this.state || !this.engine?.isReady()) {
      throw new Error(
        "Production runtime is not ready for a precision snapshot.",
      );
    }
    if (this.engine.isProcessing()) {
      throw new Error(
        "Production runtime is processing a trading stage. Try again after the stage completes.",
      );
    }
    return structuredClone(this.state);
  }
}

const runtime = { create: () => new ProductionRuntime() } as const;

export default runtime;
export { ProductionRuntime, runtime };
