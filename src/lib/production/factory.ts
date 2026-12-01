import {
  getExchange,
  TradingMode,
  type ExchangeType,
  type IExchange,
} from "@/lib/exchange";
import binanceKlineStream from "@/lib/exchange/platform/binance/kline-stream";
import {
  runWithExchangeAccount,
  type ExchangeAccount,
} from "@/lib/exchange/account-context";
import { resolveMarketTypeForTradingMode } from "@/lib/exchange/utils";
import features, { FEATURES_VPOINT_WINDOW_MS } from "@/lib/features";
import type {
  RuntimeContext,
  RuntimeDecision,
  RuntimeEngineAdapter,
  RuntimeEngineState as PrecisionRuntimeState,
  RuntimeEntryDecision,
} from "@/lib/precision/types";
import { systemLog } from "@/lib/system/logging";
import type {
  RuntimeAccountConfig,
  RuntimeControlConfig,
} from "@/lib/system/runtime";
import {
  runtimeAccountState as accountState,
  runtimeLogs,
  runtimeStorage,
} from "@/lib/system/storage";
import type { RuntimeAccountModeState } from "@/lib/system/storage";
import tradingAveraging from "@/lib/system/trading/averaging";
import autoRemove from "@/lib/system/trading/auto-remove";
import blackSwan from "@/lib/system/trading/black-swan";
import entryAction from "@/lib/system/trading/entry-action";
import pairAction from "@/lib/system/trading/pair-action";
import tradingExit from "@/lib/system/trading/exit";
import { tradeNotif } from "@/lib/system/notification";
import type { BalanceSummary, Position } from "@/lib/system/trading";
import vpoints from "@/lib/system/utils/vpoints";
import adapter from "./adapter";
import clock from "./clock";
import execution from "./execution";
import productionStages from "./stages";
import state from "./state";
import vpointFiles from "./vpoints";
import type { ProductionRuntimeFactory } from "./types";

interface AccountRuntime {
  account: RuntimeAccountConfig;
  exchange: IExchange;
  exchangeAccount: ExchangeAccount;
  mode: "live" | "sandbox";
  state: RuntimeAccountModeState;
}

type AccountRuntimes = Map<string, AccountRuntime>;

/** Merges shared management settings with one account's trading overrides. */
function effectiveTrading(
  management: PrecisionRuntimeState["config"]["management"],
  account: RuntimeAccountConfig,
) {
  return { ...management, ...account.trading };
}

/** Maps the runtime trading mode to the exchange enum. */
function toExchangeTradingMode(tradingMode?: string): TradingMode {
  return tradingMode === "futures" ? TradingMode.FUTURES : TradingMode.SPOT;
}

/** Strips runtime secrets so the engine config never carries MCP tokens. */
function buildRuntimeConfig(
  runtime: RuntimeControlConfig,
): PrecisionRuntimeState["config"]["runtime"] {
  // PROD:RUNTIME_CONFIG_ACCOUNT_SOURCE
  return { ...runtime, mcp: { tokens: [] } };
}

/** Persists one account's open positions and balance after a state change. */
async function persistAccount(
  context: { state: PrecisionRuntimeState },
  accountRuntime: AccountRuntime,
): Promise<void> {
  const balance = context.state.balance[accountRuntime.account.slug];
  if (balance) {
    accountState.syncBalance(accountRuntime.state.balance, balance);
  }
  accountRuntime.state.positions = context.state.openPositions.filter(
    (position) =>
      position.account === accountRuntime.account.slug && !position.closed,
  );
  await runtimeStorage.account.save({
    accountSlug: accountRuntime.account.slug,
    mode: accountRuntime.mode,
    state: accountRuntime.state,
  });
}

/**
 * Environment-specific approval extension running after the shared
 * guard (`precision/guard`). Only keeps the checks that need live
 * IO: the account runtime must exist, and the persisted black-swan flag
 * and catalog are re-read at the execution boundary so changes made
 * between management cycles still veto. Everything state-readable —
 * runtime toggles, account enablement, daily-PnL stop — is shared.
 * Returns why the action is refused, or undefined when it may run.
 */
async function explainActionBlock(
  decision: RuntimeDecision,
  runtimeState: PrecisionRuntimeState,
  accountRuntimes: AccountRuntimes,
): Promise<string | undefined> {
  if (!accountRuntimes.get(decision.accountSlug)) {
    return `Account ${decision.accountSlug} is not running in the engine. Restart the engine after adding or changing an account.`;
  }

  // Exits never need fresh persisted reads.
  if (decision.type === "exit") return undefined;

  const status = await runtimeStorage.status
    .load(runtimeState.mode === "sandbox" ? "sandbox" : "live")
    .catch(
      () => ({}) as Awaited<ReturnType<typeof runtimeStorage.status.load>>,
    );

  // Freshness re-read on top of `state.blackSwanProtective`: a crisis
  // flagged between management cycles still vetoes entries and averaging,
  // including forced ones.
  if (blackSwan.state.isProtective(status.blackSwan)) {
    return "Black Swan protection is active: no entry or averaging until it is back to normal.";
  }

  if (decision.type === "averaging") return undefined;

  // PROD:AUTO_REMOVE_LATEST_CONFIG_ENTRY_GUARD — the management cycle may
  // have removed this coin or tightened the minimum price after the signal
  // was prepared, so the entry guard re-reads the persisted catalog at the
  // execution boundary. Both checks also block forced entries.
  const latestCatalog = await runtimeStorage.catalog
    .load()
    .catch(() => undefined);
  if (latestCatalog) {
    const configuredSymbols = new Set(
      latestCatalog.config.management.symbols.map(autoRemove.symbol.normalize),
    );
    if (!configuredSymbols.has(autoRemove.symbol.normalize(decision.symbol))) {
      return `${decision.symbol} is not in the engine's coin list (Settings → Management), so the engine does not enter it.`;
    }
    // BOTH:BLOCK_ENTRY_BELOW_AUTO_REMOVE_MIN_PRICE
    const minimumPrice = latestCatalog.config.runtime.autoRemoveSymbolMinPrice;
    const price = runtimeState.markPriceMap[decision.symbol.toUpperCase()]?.price;
    if (autoRemove.price.isBelowMinimum({ minimumPrice, price })) {
      return `${decision.symbol} at ${price} is below the minimum coin price ${minimumPrice} (Settings → Runtime), so entries on it are blocked.`;
    }
  }

  return undefined;
}

/** What went wrong, from a thrown value. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Live refreshes the authoritative exchange balance before order
 * execution; shared by single and pair actions.
 */
async function refreshLiveBalance(
  context: RuntimeContext,
  accountRuntime: AccountRuntime,
  accountSlug: string,
): Promise<void> {
  if (accountRuntime.mode !== "live") return;
  try {
    await runWithExchangeAccount(accountRuntime.exchangeAccount, async () => {
      const exchangeBalance =
        await accountRuntime.exchange.getBalance("USDT_USDT");
      if (exchangeBalance) {
        accountState.applyLiveQuoteAsset(
          accountRuntime.state.balance,
          exchangeBalance.quoteAsset,
        );
      }
    });
    context.state.balance[accountSlug] = accountState.buildBalance({
      balance: accountRuntime.state.balance,
      positions: context.state.openPositions.filter(
        (position) =>
          position.account === accountSlug && !position.closed,
      ),
    });
  } catch (error) {
    systemLog.warn(
      `[Precision Runtime] balance refresh failed for ${accountSlug}`,
      error,
    );
  }
}

/**
 * Persists the strategy-owned state slice (`state.strategy`) for the
 * active mode — fires alongside account/vPoint flushes so a restart
 * replays strategy bookkeeping from the same commit boundary.
 */
async function persistStrategy(context: RuntimeContext): Promise<void> {
  await runtimeStorage.strategy
    .save(
      context.state.mode === "sandbox" ? "sandbox" : "live",
      context.state.strategy,
    )
    .catch((error) => {
      systemLog.error(
        "[Precision Runtime] strategy state persist failed",
        error,
      );
    });
}

function createActionHandlers(
  accountRuntimes: AccountRuntimes,
  onVPointsChanged: (
    vPointsMap: PrecisionRuntimeState["vPointsMap"],
  ) => Promise<void>,
): Pick<
  RuntimeEngineAdapter,
  "onAction" | "onPairAction" | "onExit" | "onStateChange" | "onActionEnvGuard"
> {
  const onActionEnvGuard: RuntimeEngineAdapter["onActionEnvGuard"] = async (
    decision,
    context,
  ) => {
    const reason = await explainActionBlock(decision, context.state, accountRuntimes);
    // PROD:ACTION_REFUSAL_REASON — the reason rides the decision, so a manual
    // or armed entry reports why it was turned down instead of a bare "not filled".
    if (reason && (decision.type === "entry" || decision.type === "averaging")) {
      decision.blockReason = reason;
    }
    return !reason;
  };

  const onAction: RuntimeEngineAdapter["onAction"] = async (
    decision,
    context,
  ) => {
    const accountRuntime = accountRuntimes.get(decision.accountSlug);
    if (!accountRuntime) return null;

    let actionError: unknown;
    const executeSafely = async <T>(
      fn: () => T | Promise<T>,
    ): Promise<T | null> => {
      try {
        return await fn();
      } catch (error) {
        actionError = error;
        systemLog.error(
          `[Precision Runtime] ${decision.type} failed for ` +
            `${decision.accountSlug}/${decision.symbol}`,
          error,
        );
        // PROD:ACTION_REFUSAL_REASON — a failed order is kept in the
        // dashboard's Error Logs, not only in the server console.
        await runtimeLogs
          .appendError({
            details: { account: decision.accountSlug, mode: accountRuntime.mode, symbol: decision.symbol },
            error,
            source: `runtime.action.${decision.type}`,
          })
          .catch(() => undefined);
        return null;
      }
    };
    const runInAccount = <T>(fn: () => Promise<T>) =>
      runWithExchangeAccount(accountRuntime.exchangeAccount, fn);

    await refreshLiveBalance(context, accountRuntime, decision.accountSlug);

    // Sandbox shares the exact simulated fills used by backtest — one code
    // path for position math; only the fill source differs from live.
    // pairEntry never reaches onAction — the engine dispatches it to
    // onPairAction; returning null keeps this executor total.
    // BOTH:ENTRY_GATE_SKIP_NO_NOTIF — a decision refused by an entry gate is
    // a skip, not a failure: no error log, no notification; the blocking
    // reason stays visible through the dashboard entry diagnostics.
    let position: Position | null;
    let gateSkipped = false;
    if (decision.type === "pairEntry") {
      position = null;
    } else if (accountRuntime.mode === "sandbox") {
      if (decision.type === "entry") {
        const result = await executeSafely(() =>
          entryAction.executeWithReason(context, decision),
        );
        position = result?.position ?? null;
        gateSkipped =
          actionError === undefined &&
          !position &&
          Boolean(result?.blockReason);
        // The reason rides the decision into `onActionResult` so the
        // strategy can persist why the re-entry stayed empty.
        if (gateSkipped) decision.blockReason = result?.blockReason;
      } else if (decision.type === "averaging") {
        const result = await executeSafely(() =>
          tradingAveraging.executeWithReason(context, decision),
        );
        position = result?.position ?? null;
        // A refused plan is a guard veto, not a crash — the reason rides the
        // decision into onActionResult and the failure notification.
        if (!position && result?.blockReason) {
          decision.blockReason = result.blockReason;
        }
      } else {
        position = await executeSafely(() =>
          tradingExit.execute(context, decision),
        );
      }
    } else if (decision.type === "entry") {
      // Live places real exchange orders, then applies the executed fill
      // through the same position math the simulation uses.
      const result = await executeSafely(() =>
        runInAccount(() =>
          execution.entry({
            context,
            decision,
            exchange: accountRuntime.exchange,
          }),
        ),
      );
      position = result?.position ?? null;
      gateSkipped =
        actionError === undefined && !position && Boolean(result?.blockReason);
      if (gateSkipped) decision.blockReason = result?.blockReason;
    } else if (decision.type === "averaging") {
      const result = await executeSafely(() =>
        runInAccount(() =>
          execution.averaging({
            context,
            decision,
            exchange: accountRuntime.exchange,
          }),
        ),
      );
      position = result?.position ?? null;
      if (!position && result?.blockReason) {
        decision.blockReason = result.blockReason;
      }
    } else {
      position = await executeSafely(() =>
        runInAccount(() =>
          execution.exit({
            context,
            decision,
            exchange: accountRuntime.exchange,
          }),
        ),
      );
    }

    // PROD:NOTIF_ENTRY / NOTIF_EXIT / NOTIF_AVERAGE + *_FAILED variants.
    // Delivery is environment-registered; a notification failure must never
    // mask the execution result.
    try {
      if (position) {
        await tradeNotif.executed({
          context,
          decision,
          mode: accountRuntime.mode,
          position,
        });
      } else if (!gateSkipped) {
        await tradeNotif.failed({
          context,
          decision,
          error:
            actionError ??
            new Error(
              decision.blockReason ??
                `${decision.type} execution produced no position`,
            ),
          mode: accountRuntime.mode,
        });
      }
    } catch (notifError) {
      systemLog.error(
        `[Precision Runtime] ${decision.type} notification failed for ` +
          `${decision.accountSlug}/${decision.symbol}`,
        notifError,
      );
    }

    // PROD:ACTION_REFUSAL_REASON — what the exchange or the execution said
    // rides the decision, so the operator sees it where they asked.
    if (
      !position &&
      actionError !== undefined &&
      (decision.type === "entry" || decision.type === "averaging") &&
      !decision.blockReason
    ) {
      decision.blockReason = `The order failed: ${errorText(actionError)}`;
    }

    return position;
  };

  // BOTH:PAIR_ENTRY_ATOMIC — the pair executes leg-by-leg through the same
  // simulated/live executors as single entries; when a later leg fails the
  // filled legs unwind (compensating close live, discard in simulation) so
  // an account never holds an unpaired leg from a partial fill.
  const onPairAction: RuntimeEngineAdapter["onPairAction"] = async (
    decision,
    context,
  ) => {
    const accountRuntime = accountRuntimes.get(decision.accountSlug);
    if (!accountRuntime) return null;

    let actionError: unknown;
    const runInAccount = <T>(fn: () => Promise<T>) =>
      runWithExchangeAccount(accountRuntime.exchangeAccount, fn);

    await refreshLiveBalance(context, accountRuntime, decision.accountSlug);

    // PROD:VALIDATE_HEDGE_POSITION_MODE — pair entries need hedge mode on
    // live. The configured mode flows into the exchange adapter, which
    // throws when the authoritative account mode disagrees; an adapter
    // without the probe cannot verify and is left to reject the orders.
    if (
      accountRuntime.mode === "live" &&
      accountRuntime.account.futuresPositionMode === "HEDGE" &&
      accountRuntime.exchange.getFuturesPositionMode
    ) {
      try {
        const actual = await runInAccount(() =>
          accountRuntime.exchange.getFuturesPositionMode!(),
        );
        if (actual !== "HEDGE") {
          throw new Error(
            `Pair entry requires hedge mode: ${decision.accountSlug} ` +
              `account is in ${actual} mode`,
          );
        }
      } catch (error) {
        systemLog.error(
          `[Precision Runtime] hedge-mode verification failed for ` +
            `${decision.accountSlug}/${decision.symbol}`,
          error,
        );
        await tradeNotif
          .failed({ context, decision, error, mode: accountRuntime.mode })
          .catch(() => undefined);
        return null;
      }
    }

    let pairGateSkipped = false;
    const executeLeg = async (leg: RuntimeEntryDecision) => {
      const result =
        accountRuntime.mode === "sandbox"
          ? entryAction.executeWithReason(context, leg)
          : await runInAccount(() =>
              execution.entry({
                context,
                decision: leg,
                exchange: accountRuntime.exchange,
              }),
            );

      // A gate-refused leg aborts the pair quietly — the skip is not an
      // execution failure, so it must not raise the failed notification.
      // The reason is stamped on the leg (and mirrored onto the pair
      // decision below) so `onActionResult` can persist why it stayed empty.
      if (!result.position && result.blockReason) {
        leg.blockReason = result.blockReason;
        pairGateSkipped = true;
        return null;
      }

      return result.position;
    };

    let filled: Position[] | null;
    try {
      filled = await pairAction.execute({
        context,
        decision,
        executeLeg,
        rollbackLeg: async (leg, position) => {
          if (accountRuntime.mode === "sandbox") {
            // Simulated legs were never committed — the discard is the
            // rollback; logged so the aborted pair is auditable.
            systemLog.warn(
              `[Precision Runtime] pair leg rolled back ` +
                `${position.symbol} ${position.direction} ` +
                `(${decision.accountSlug})`,
            );
            return;
          }
          await runInAccount(() =>
            execution.closeLeg({
              context,
              position,
              exchange: accountRuntime.exchange,
              reason: `pair leg ${leg.direction} failed`,
            }),
          );
        },
      });
    } catch (error) {
      actionError = error;
      systemLog.error(
        `[Precision Runtime] pairEntry failed for ` +
          `${decision.accountSlug}/${decision.symbol}`,
        error,
      );
      filled = null;
    }

    if (pairGateSkipped) {
      decision.blockReason = decision.legs.find(
        (leg) => leg.blockReason,
      )?.blockReason;
    }

    try {
      if (filled) {
        // Each leg is a real fill — notify per leg with its own decision so
        // the entry title/dedupe identity stay accurate.
        for (const [index, position] of filled.entries()) {
          await tradeNotif.executed({
            context,
            decision: decision.legs[index],
            mode: accountRuntime.mode,
            position,
          });
        }
      } else if (!pairGateSkipped) {
        await tradeNotif.failed({
          context,
          decision,
          error:
            actionError ??
            new Error("pairEntry execution produced no positions"),
          mode: accountRuntime.mode,
        });
      }
    } catch (notifError) {
      systemLog.error(
        `[Precision Runtime] pairEntry notification failed for ` +
          `${decision.accountSlug}/${decision.symbol}`,
        notifError,
      );
    }

    return filled;
  };

  const onExit: RuntimeEngineAdapter["onExit"] = async (position, context) => {
    const accountRuntime = accountRuntimes.get(position.account);
    if (!accountRuntime) return;
    await persistAccount(context, accountRuntime);
    // PROD:STRATEGY_STATE_PERSIST — a close is the commit boundary for
    // strategy bookkeeping (pending pair closes, role ledgers) written in
    // onActionResult just before this hook.
    await persistStrategy(context);
    await runtimeStorage.history
      .append({ mode: accountRuntime.mode, position })
      .catch((error) => {
        systemLog.error(
          `[Precision Runtime] history append failed for ` +
            `${position.account}/${position.symbol}`,
          error,
        );
      });
  };

  const onStateChange: RuntimeEngineAdapter["onStateChange"] = async (
    context,
    accountSlug,
  ) => {
    const accountRuntime = accountRuntimes.get(accountSlug);
    if (!accountRuntime) return;
    await persistAccount(context, accountRuntime);
    // Entries and averagings write `usedBy` markers on vPoints right before this
    // hook fires; flushing the retained window writes those markers to disk.
    await onVPointsChanged(context.state.vPointsMap);
    await persistStrategy(context);
  };

  return {
    onAction,
    onPairAction,
    onExit,
    onStateChange,
    onActionEnvGuard,
  };
}

/** Recent vPoints seeded per symbol when production boots. */
const BOOTSTRAP_VPOINT_COUNT = 7;

function createProductionFactory(): ProductionRuntimeFactory {
  const accountRuntimes: AccountRuntimes = new Map();
  const symbolExchangeMap = new Map<string, ExchangeType>();
  let latestState: PrecisionRuntimeState | undefined;

  /** Merges the given vPoints into each symbol's persisted volatility file. */
  const persistVPointsToFiles = async (
    vPointsMap: PrecisionRuntimeState["vPointsMap"],
  ) => {
    for (const [symbol, points] of Object.entries(vPointsMap)) {
      const exchangeType = symbolExchangeMap.get(symbol.toUpperCase());
      if (!exchangeType || points.length === 0) continue;
      try {
        await vpointFiles.persistPoints({ exchangeType, symbol, points });
      } catch (error) {
        systemLog.warn(
          `[Precision Runtime] vPoint persist failed for ${symbol}`,
          error,
        );
      }
    }
  };

  const createState: ProductionRuntimeFactory["createState"] = async () => {
    accountRuntimes.clear();
    symbolExchangeMap.clear();
    const catalog = await runtimeStorage.catalog.load();
    const mode = catalog.mode;
    const openPositions: Position[] = [];
    const balance: Record<string, BalanceSummary> = {};
    const vPointsMap: PrecisionRuntimeState["vPointsMap"] = {};
    const vPointSources = new Map<
      string,
      { exchangeType: ExchangeType; symbol: string }
    >();

    // PROD:RUNTIME_ACCOUNT_STATE_LOAD
    for (const account of catalog.config.accounts) {
      try {
        const trading = effectiveTrading(catalog.config.management, account);
        const accountModeState = await runtimeStorage.account.load({
          accountSlug: account.slug,
          mode,
        });
        const exchange = getExchange(trading.exchangeType, {
          defaultTradingMode: toExchangeTradingMode(trading.tradingMode),
          // PROD:VALIDATE_HEDGE_POSITION_MODE — the configured futures
          // position mode is handed to the exchange adapter, which verifies
          // it against the authoritative account mode before orders.
          futuresPositionMode: account.futuresPositionMode,
        });
        const exchangeAccount = accountState.toExchangeAccount(account);

        if (mode === "sandbox") {
          accountState.ensureSandboxBalance(
            accountModeState,
            account.sandbox.initialBalanceUSDT,
          );
        } else {
          try {
            await runWithExchangeAccount(exchangeAccount, async () => {
              const exchangeBalance =
                await exchange.getBalance("USDT_USDT");
              if (exchangeBalance) {
                accountState.applyLiveQuoteAsset(
                  accountModeState.balance,
                  exchangeBalance.quoteAsset,
                );
              }
            });
          } catch (error) {
            systemLog.warn(
              `[Precision Runtime] initial balance refresh failed for ${account.slug}`,
              error,
            );
          }
        }

        const runtime: AccountRuntime = {
          account,
          exchange,
          exchangeAccount,
          mode,
          state: accountModeState,
        };
        accountRuntimes.set(account.slug, runtime);
        balance[account.slug] = accountState.buildBalance({
          balance: accountModeState.balance,
          positions: accountModeState.positions,
        });
        openPositions.push(
          ...accountModeState.positions.filter(
            (position) => !position.closed,
          ),
        );

        for (const symbol of catalog.config.management.symbols) {
          const normalized = symbol.toUpperCase();
          symbolExchangeMap.set(normalized, trading.exchangeType);
          vPointSources.set(`${trading.exchangeType}:${normalized}`, {
            exchangeType: trading.exchangeType,
            symbol: normalized,
          });
        }
      } catch (error) {
        systemLog.error(
          `[Precision Runtime] account load failed for ${account.slug}`,
          error,
        );
      }
    }

    if (accountRuntimes.size === 0) {
      throw new Error("Precision production runtime has no loadable accounts.");
    }

    // PROD:AUTO_REMOVE_COIN_WITH_OPEN_POSITION — a coin removed from Symbols
    // while its position stays open must keep its volatility seed and market
    // sync so Speedup/Standard Monitoring can still manage the trade.
    for (const position of openPositions) {
      const accountRuntime = accountRuntimes.get(position.account);
      if (!accountRuntime) continue;
      const normalized = autoRemove.symbol.normalize(position.symbol);
      if (!normalized) continue;
      symbolExchangeMap.set(
        normalized,
        accountRuntime.exchange.exchangeType,
      );
      vPointSources.set(
        `${accountRuntime.exchange.exchangeType}:${normalized}`,
        {
          exchangeType: accountRuntime.exchange.exchangeType,
          symbol: normalized,
        },
      );
    }

    const currentTime = Date.now();

    // PROD:VPOINTS_BOOTSTRAP_FROM_STORAGE
    // Seeds vPointsMap from the persisted per-symbol volatility files instead
    // of transient model memory: each file keeps the full detected point list
    // including `usedBy` markers, so a restart does not re-consume
    // entry signals. The latest 7 points are injected, expanded by the shared
    // retention rule so the feature-envelope window and open positions keep
    // their referenced/post-entry vPoints. Runtime market updates merge new
    // points on top of this seed.
    for (const source of vPointSources.values()) {
      const points = await runtimeStorage.vpoints.read({
        exchangeType: source.exchangeType,
        symbol: source.symbol,
      });
      if (!points?.length) continue;
      const retained = vpoints.retainRecent({
        symbol: source.symbol,
        points,
        positions: openPositions,
        recent: BOOTSTRAP_VPOINT_COUNT,
        // The feature store computes against the trailing pivot envelope —
        // a restart must reseed the full window, not just the latest 7.
        sinceMs: currentTime - FEATURES_VPOINT_WINDOW_MS,
      });
      if (retained.length > (vPointsMap[source.symbol]?.length ?? 0)) {
        vPointsMap[source.symbol] = retained;
      }
    }

    // Hydrate the shared guard's state inputs from persisted status: the
    // combined daily-PnL accumulator and the black-swan flag, so the first
    // cycle guards exactly like a steady-state restart.
    const persistedStatus = await runtimeStorage.status
      .load(mode === "sandbox" ? "sandbox" : "live")
      .catch(
        () =>
          ({}) as Awaited<ReturnType<typeof runtimeStorage.status.load>>,
      );

    // PROD:STRATEGY_STATE_LOAD — the strategy-owned slot resumes across
    // restarts exactly where the last commit flush left it.
    const persistedStrategy = await runtimeStorage.strategy
      .load(mode === "sandbox" ? "sandbox" : "live")
      .catch(() => undefined);

    const persistedBlackSwan = blackSwan.state.normalize(
      persistedStatus.blackSwan,
      currentTime,
    );

    // PROD:FEATURES_STATE_LOAD — the feature-store trails
    // (`priceNormalized.history`) resume across restarts exactly where the
    // last flush left them; absent on first boot, `features.update` then
    // reseeds each trail by replaying the persisted pivot timeline.
    const persistedFeatures = await runtimeStorage.features
      .load(mode === "sandbox" ? "sandbox" : "live")
      .catch(() => undefined);

    const runtimeState = state.create({
      balance,
      blackSwanProtective: blackSwan.state.isProtective(persistedBlackSwan),
      blackSwanStatus: persistedBlackSwan,
      config: {
        accounts: catalog.config.accounts,
        management: catalog.config.management,
        runtime: buildRuntimeConfig(catalog.config.runtime),
      },
      currentTime,
      dailyPnlDay: persistedStatus.dailyPnlLimitState?.d,
      dailyPnlUsdt: persistedStatus.dailyPnlLimitState?.usdt,
      mode,
      openPositions,
      strategy: persistedStrategy,
      features: persistedFeatures,
      vPointsMap,
      markPriceMap: {},
    });
    latestState = runtimeState;
    return runtimeState;
  };

  const createAdapter: ProductionRuntimeFactory["createAdapter"] = async ({
    signal,
  }) => {
    if (!latestState || accountRuntimes.size === 0) {
      throw new Error("Production state must be created before its adapter.");
    }

    const firstRuntime = accountRuntimes.values().next()
      .value as AccountRuntime;
    const handlers = createActionHandlers(
      accountRuntimes,
      persistVPointsToFiles,
    );
    // PROD:MARKET_LIVE_FEED — the kline websocket feed is one shared
    // process-level socket; it self-closes when nothing tracks it so
    // engine restarts and one-shot manual passes never leak connections.
    // Futures streams from the documented market host; the feed's
    // markPrice() is the futures kline trade-close that fills the
    // runtime markPriceMap, not Binance's @markPrice index/funding/
    // liquidation mark. Spot candles are a different market and are
    // never used for futures price or volatility decisions — a symbol
    // the stream cannot serve falls back to per-symbol REST reads.
    const liveFeed =
      firstRuntime.exchange.exchangeType === "binance"
        ? binanceKlineStream.shared({
            marketType: resolveMarketTypeForTradingMode(
              latestState.config.management.tradingMode,
            ),
          })
        : undefined;
    return adapter.create({
      clock: clock.create({ signal }),
      exchange: firstRuntime.exchange,
      getBalance: async (accountSlug) =>
        latestState?.balance[accountSlug ?? ""]?.available ?? 0,
      liveFeed,
      onAction: handlers.onAction,
      onPairAction: handlers.onPairAction,
      onCycleComplete: productionStages.cycleComplete,
      onExit: handlers.onExit,
      onFeatureUpdate: async (context) => {
        const previous = context.state.features;
        await features.refresh(context);
        // PROD:FEATURES_STATE_PERSIST — trails move only when a pivot shifts
        // a reading, so a changedCoins diff keeps the flush sparse instead
        // of rewriting `features.json` every tick.
        const next = context.state.features;
        if (
          next !== undefined &&
          features.changedCoins(previous?.coins, next.coins).length > 0
        ) {
          await runtimeStorage.features
            .save(
              context.state.mode === "sandbox" ? "sandbox" : "live",
              next,
            )
            .catch((error) => {
              systemLog.error(
                "[Precision Runtime] features persist failed",
                error,
              );
            });
        }
      },
      onManagement: productionStages.management,
      onNewVPoint: async (symbol, newVPoint) => {
        // Each detected point is merged into the shared volatility file
        // immediately so a restart seeds from fresh data instead of
        // re-fetching the whole detection window.
        await persistVPointsToFiles({ [symbol.toUpperCase()]: [newVPoint] });
      },
      onRiskSentinel: productionStages.riskSentinel,
      onStageStats: productionStages.stageStats,
      onStateChange: handlers.onStateChange,
      onActionEnvGuard: handlers.onActionEnvGuard,
      signal,
    });
  };

  return { createAdapter, createState };
}

const factory = { create: createProductionFactory, handlers: createActionHandlers } as const;

export default factory;
export { createProductionFactory, factory };
