import type {
  RuntimeContext,
  RuntimeEntryDecision,
} from "@/lib/precision/types";
import type {
  RuntimeAccountTradingConfig,
  RuntimeManagementConfig,
} from "../runtime";
import { systemLog } from "../logging";
import format from "../utils/format";
import type {
  BalanceSummary,
  EntryRecommendation,
  Position,
  PositionAveragingState,
  PositionExecutionMode,
} from "./types";
import { TradingMode } from "@/lib/exchange/types";
import { resolveVolatilityThreshold } from "../constants";

import autoRemove from "./auto-remove";
import runtimeEntryLeverage from "./leverage";
import lateEntryVPointDrift from "./late-entry-vpoint-drift";
import reserve from "./reserve";

const resolveEntryLeverage = runtimeEntryLeverage.resolve;

type EntryExecutionConfig = RuntimeAccountTradingConfig &
  RuntimeManagementConfig;

export interface EntryFundingPlan {
  adjustedNotionalUsdt: number;
  availableNotionalUsdt: number;
  bailoutBufferUsdt: number;
  blockCode?: string;
  blockReason?: string;
  estimatedFeeUsdt: number;
  estimatedMarginUsdt: number;
  marginRate: number;
  projectedWatchState?: PositionAveragingState;
  reserveBudgetUsdt: number;
  spendableAfterEntryUsdt: number;
  spendableUsdt: number;
  totalRequiredUsdt: number;
}

function getMark(
  context: RuntimeContext,
  symbol: string,
): { price: number; lastUpdated: number } | null {
  const mark = context.state.markPriceMap[symbol.toUpperCase()];
  if (
    !mark ||
    !Number.isFinite(mark.price) ||
    mark.price <= 0 ||
    !Number.isFinite(mark.lastUpdated)
  ) {
    return null;
  }

  return mark;
}

/**
 * Shared management settings plus the Trading config the entry is sized
 * with: the operator's own for a manual position, else the account's.
 */
function getEffectiveConfig(
  context: RuntimeContext,
  decision: RuntimeEntryDecision,
): EntryExecutionConfig {
  // BOTH:MANUAL_POSITION_OWN_CONFIG
  return {
    ...context.state.config.management,
    ...(decision.trading ??
      context.helper.getAccountConfig(decision.accountSlug)),
  };
}

function getSpendableBalance(context: RuntimeContext, accountSlug: string) {
  const balance: BalanceSummary =
    context.helper.getAccountBalance(accountSlug);
  const spendable = Number.isFinite(balance.spendable)
    ? balance.spendable
    : balance.available - balance.reserved - balance.safeHaven;

  return {
    balance,
    spendable: Math.max(0, spendable),
  };
}

function getFeeRate(
  context: RuntimeContext,
  config: EntryExecutionConfig,
  side: "buy" | "sell",
): number {
  return Math.max(
    0,
    context.adapter.exchange.getFeeRate({
      side,
      type: config.orderType ?? "taker",
    }),
  );
}

function resolveRequestedEntryMargin(
  decision: RuntimeEntryDecision,
  spendableUsdt: number,
): number {
  const signal = decision.entrySignal;
  const configuredMargin = Number(signal.investAmount);

  // An already-resolved recommendation is a margin amount, not a probability
  // budget. This is how the dynamic/backtest recommendation contract defines it.
  if (Number.isFinite(configuredMargin) && configuredMargin > 0) {
    return configuredMargin;
  }

  const probability = Number(signal.amountProbab);
  const allocation =
    Number.isFinite(probability) && probability > 0
      ? Math.min(1, probability)
      : 0;
  const runtimeBudget = Math.max(0, spendableUsdt);
  return Math.floor(runtimeBudget * allocation);
}

/**
 * Calculates the production entry funding plan without mutating balances.
 */
function calculateEntryFundingPlan(params: {
  activePositions: Array<Pick<Position, "strategy">>;
  config: RuntimeAccountTradingConfig;
  direction: "LONG" | "SHORT";
  entryLevel: number;
  feeRate: number;
  leverage: number;
  requestedMarginUsdt: number;
  reservedQuoteAsset: number;
  spendableQuoteAsset: number;
  tradingMode: TradingMode;
  volume24h?: number;
}): EntryFundingPlan {
  const feeRate = Number.isFinite(params.feeRate)
    ? Math.max(0, params.feeRate)
    : 0;
  const leverage = Math.max(
    1,
    Number.isFinite(params.leverage) ? params.leverage : 1,
  );
  const spendableUsdt = Math.max(
    0,
    params.spendableQuoteAsset - params.reservedQuoteAsset,
  );
  const watchEnabled = params.config.enableWatchLogic !== false;
  const reserveLevels = params.config.watchReserveLevels ?? 2;
  const pctAlloc = params.config.watchReservePctAlloc ?? 2;
  const marginRate =
    params.tradingMode === TradingMode.SPOT
      ? 1
      : (1 - feeRate) / leverage + feeRate;
  // BOTH:ADJUST_ENTRY_AMOUNT
  const adjustedMarginBudget =
    marginRate > 0
      ? reserve.entry.adjustMarginForConfig({
          desiredMarginUsdt: params.requestedMarginUsdt,
          spendableUsdt,
          enableWatchLogic: watchEnabled,
          entrySpareBufferEnabled:
            params.config.entrySpareBufferEnabled !== false,
          reserveLevels,
          pctAlloc,
          maxEntryBased24HourVolPct:
            params.config.maxEntryBased24HourVolPct ?? 0.2,
          volume24h: params.volume24h,
          maxEntryMarginPct: params.config.maxEntryMarginPct ?? 0,
          maxEntryMargin: params.config.maxEntryMargin ?? 0,
        })
      : 0;
  const adjustedNotionalUsdt =
    marginRate > 0 ? adjustedMarginBudget / marginRate : 0;
  const estimatedFeeUsdt = adjustedNotionalUsdt * feeRate;
  const availableNotionalUsdt =
    adjustedNotionalUsdt - estimatedFeeUsdt;
  const estimatedMarginUsdt =
    params.tradingMode === TradingMode.SPOT
      ? adjustedNotionalUsdt
      : availableNotionalUsdt / leverage + estimatedFeeUsdt;
  const projectedWatchState = watchEnabled
    ? reserve.state.build({
        direction: params.direction,
        baseMarginUsdt: estimatedMarginUsdt,
        entryLevel: params.entryLevel,
        reserveLevels,
        maxNextLevels:
          params.config.watchMaxNextAveragingLevels ?? reserveLevels,
        pctAlloc,
      })
    : undefined;
  const reserveBudgetUsdt = reserve.state.getReservedRemainingUsdt(
    projectedWatchState,
  );
  const totalRequiredUsdt = estimatedMarginUsdt + reserveBudgetUsdt;
  const bailoutGate =
    reserve.balance.canKeepSpendableForLargestUnreservedBailout({
      activePositions: params.activePositions,
      entryMarginUsdt: estimatedMarginUsdt,
      projectedWatchState,
      reserveBudgetUsdt,
      spendableUsdt,
    });

  let blockCode: string | undefined;
  let blockReason: string | undefined;
  if (adjustedMarginBudget < reserve.constants.minimalUsdtToTrade) {
    blockCode = "ENTRY_AMOUNT_TOO_SMALL";
    blockReason =
      "Entry margin too small " +
      `${adjustedMarginBudget.toFixed(2)} ` +
      `minimal ${reserve.constants.minimalUsdtToTrade.toFixed(2)}`;
  } else if (spendableUsdt < totalRequiredUsdt) {
    // BOTH:HAVE_ENOUGH_TO_RESERVED
    blockCode = "INSUFFICIENT_ENTRY_RESERVE";
    blockReason =
      "Not enough spendable balance to buy with reserve. " +
      `spendableUSDT:${spendableUsdt.toFixed(2)} ` +
      `entryMarginUSDT:${estimatedMarginUsdt.toFixed(2)} ` +
      `reserveBudgetUSDT:${reserveBudgetUsdt.toFixed(2)} ` +
      `totalRequiredUSDT:${totalRequiredUsdt.toFixed(2)} ` +
      `reservedUSDT:${params.reservedQuoteAsset.toFixed(2)}`;
  } else if (!bailoutGate.canEnter) {
    // BOTH:ALWAYS_HAVE_SPENDABLE_TO_BAILING_OUT
    blockCode = "INSUFFICIENT_BAILOUT_BUFFER";
    blockReason =
      "Not enough spendable balance to keep bailout buffer. " +
      `spendableUSDT:${spendableUsdt.toFixed(2)} ` +
      `entryMarginUSDT:${estimatedMarginUsdt.toFixed(2)} ` +
      `reserveBudgetUSDT:${reserveBudgetUsdt.toFixed(2)} ` +
      `spendableAfterEntryUSDT:${bailoutGate.spendableAfterEntryUsdt.toFixed(2)} ` +
      `largestUnreservedBailoutUSDT:${bailoutGate.largestUnreservedBailoutUsdt.toFixed(2)} ` +
      `reservedUSDT:${params.reservedQuoteAsset.toFixed(2)}`;
  }

  return {
    adjustedNotionalUsdt,
    availableNotionalUsdt,
    bailoutBufferUsdt: bailoutGate.largestUnreservedBailoutUsdt,
    blockCode,
    blockReason,
    estimatedFeeUsdt,
    estimatedMarginUsdt,
    marginRate,
    projectedWatchState,
    reserveBudgetUsdt,
    spendableAfterEntryUsdt: bailoutGate.spendableAfterEntryUsdt,
    spendableUsdt,
    totalRequiredUsdt,
  };
}

function createEmptyAveragingState(
  entryLevel: number,
  baseMarginUsdt: number,
): PositionAveragingState {
  return {
    entryLevel,
    lastHandledLevel: entryLevel,
    reserveBaseMarginUsdt: baseMarginUsdt,
    reservedRemainingMarginUsdt: 0,
    steps: [],
  };
}

/** Everything needed to fill an approved entry decision, in any mode. */
export interface EntryPlan {
  config: EntryExecutionConfig;
  direction: "LONG" | "SHORT";
  entryLevel: number;
  feeRate: number;
  fundingPlan: EntryFundingPlan;
  leverage: number;
  markPrice: number;
  preferredQuantity: number;
  signal: EntryRecommendation;
  watch: {
    enabled: boolean;
    maxNextLevels: number;
    pctAlloc: number;
    reserveLevels: number;
  };
}

/** An executed entry fill: mark-priced in simulation, exchange-priced live. */
export interface EntryFill {
  executionMode: PositionExecutionMode;
  message?: string;
  price: number;
  quantity: number;
  t: number;
}

/** A plan attempt: the executable plan plus the gate reason when blocked. */
export interface EntryPlanAttempt {
  blockReason?: string;
  plan: EntryPlan | null;
}

/**
 * Computes the entry funding plan for an approved decision without executing.
 * Both simulated fills and live order placement share this plan. When the
 * plan cannot be built, `blockReason` names the gate that stopped it.
 */
function planAttempt(
  context: RuntimeContext,
  decision: RuntimeEntryDecision,
): EntryPlanAttempt {
  const symbol = decision.symbol.toUpperCase();
  const mark = getMark(context, symbol);
  if (!mark) {
    return {
      blockReason: `No valid mark price for ${symbol}; entry skipped.`,
      plan: null,
    };
  }

  const config = getEffectiveConfig(context, decision);
  const { balance, spendable } = getSpendableBalance(
    context,
    decision.accountSlug,
  );
  const signal = decision.entrySignal;

  // BOTH:BLOCK_ENTRY_BELOW_AUTO_REMOVE_MIN_PRICE — execution-time check on
  // the latest mark. Unlike the drift guard this also blocks forced manual
  // entries: the configured minimum is an absolute coin-quality floor.
  const autoRemoveMinPrice = Math.max(
    0,
    Number(context.state.config.runtime.autoRemoveSymbolMinPrice) || 0,
  );
  if (
    autoRemove.price.isBelowMinimum({
      minimumPrice: autoRemoveMinPrice,
      price: mark.price,
    })
  ) {
    const reason =
      `Entry blocked because ${symbol}'s latest price ${mark.price} USDT ` +
      `is below the configured coin-management minimum of ` +
      `${autoRemoveMinPrice} USDT.`;
    systemLog.info(reason);
    return { blockReason: reason, plan: null };
  }

  // BOTH:LATE_ENTRY_VPOINT_PRICE_DRIFT_PCT — final execution check on the
  // freshest mark, after the decision-time gate in entry.findDecisions.
  // Operator-forced manual entries are exempt: the request is explicit.
  if (!decision.manual) {
    const drift = lateEntryVPointDrift.evaluate(
      {
        currentPrice: mark.price,
        direction: decision.direction,
        enabled: config.lateEntryVPointPriceDriftEnabled,
        limitPct: config.lateEntryVPointPriceDriftPct,
        vPointPrice: signal.p,
      },
      resolveVolatilityThreshold(context.state.config.management),
    );
    if (drift.blocked) {
      const reason = drift.reason ?? "Entry blocked by late-entry drift.";
      systemLog.debug(reason);
      return { blockReason: reason, plan: null };
    }
  }

  const leverage = resolveEntryLeverage({
    config,
    entrySignal: signal,
    tradingMode: config.tradingMode,
  });
  const feeRate = getFeeRate(context, config, "buy");
  const requestedMarginUsdt = resolveRequestedEntryMargin(decision, spendable);
  if (requestedMarginUsdt <= 0) {
    return {
      blockReason:
        `Resolved entry margin for ${symbol} is ` +
        `${requestedMarginUsdt.toFixed(2)} USDT; nothing spendable to allocate.`,
      plan: null,
    };
  }

  const direction = decision.direction;
  const activePositions = context.state.openPositions.filter(
    (position) => position.account === decision.accountSlug && !position.closed,
  );
  const fundingPlan = calculateEntryFundingPlan({
    activePositions,
    config,
    direction,
    entryLevel: signal.lvl ?? 0,
    feeRate,
    leverage,
    requestedMarginUsdt,
    reservedQuoteAsset: balance.reserved,
    spendableQuoteAsset: Math.max(0, balance.available - balance.safeHaven),
    tradingMode: config.tradingMode,
    volume24h: context.state.volume24hMap?.[symbol],
  });

  if (fundingPlan.blockCode) {
    return {
      blockReason: fundingPlan.blockReason ?? fundingPlan.blockCode,
      plan: null,
    };
  }
  if (
    fundingPlan.estimatedMarginUsdt < reserve.constants.minimalUsdtToTrade
  ) {
    return {
      blockReason:
        `Entry margin too small ` +
        `${fundingPlan.estimatedMarginUsdt.toFixed(2)} ` +
        `minimal ${reserve.constants.minimalUsdtToTrade.toFixed(2)}`,
      plan: null,
    };
  }
  if (
    fundingPlan.estimatedMarginUsdt +
      fundingPlan.estimatedFeeUsdt +
      fundingPlan.reserveBudgetUsdt >
    fundingPlan.spendableUsdt
  ) {
    return {
      blockReason:
        "Entry cost exceeds spendable balance. " +
        `spendableUSDT:${fundingPlan.spendableUsdt.toFixed(2)} ` +
        `entryMarginUSDT:${fundingPlan.estimatedMarginUsdt.toFixed(2)} ` +
        `estimatedFeeUSDT:${fundingPlan.estimatedFeeUsdt.toFixed(2)} ` +
        `reserveBudgetUSDT:${fundingPlan.reserveBudgetUsdt.toFixed(2)}`,
      plan: null,
    };
  }

  const reserveLevels = config.watchReserveLevels ?? 2;

  return {
    plan: {
      config,
      direction,
      entryLevel: signal.lvl ?? 0,
      feeRate,
      fundingPlan,
      leverage,
      markPrice: mark.price,
      // Orders are sized by the fee-adjusted notional, not the margin budget.
      preferredQuantity: fundingPlan.availableNotionalUsdt / mark.price,
      signal,
      watch: {
        enabled: config.enableWatchLogic !== false,
        maxNextLevels: config.watchMaxNextAveragingLevels ?? reserveLevels,
        pctAlloc: config.watchReservePctAlloc ?? 2,
        reserveLevels,
      },
    },
  };
}

/**
 * Computes the entry funding plan for an approved decision without executing.
 * Both simulated fills and live order placement share this plan.
 */
function buildPlan(
  context: RuntimeContext,
  decision: RuntimeEntryDecision,
): EntryPlan | null {
  return planAttempt(context, decision).plan;
}

/**
 * Builds the open-position record from an executed fill. Margin, fees, and the
 * reserve watch state are derived from the actual filled price and quantity —
 * identical math for simulated and exchange fills.
 */
function applyFill(
  context: RuntimeContext,
  decision: RuntimeEntryDecision,
  plan: EntryPlan,
  fill: EntryFill,
): Position | null {
  if (
    !Number.isFinite(fill.price) ||
    fill.price <= 0 ||
    !Number.isFinite(fill.quantity) ||
    fill.quantity <= 0
  ) {
    return null;
  }

  const notionalUsdt = fill.price * fill.quantity;
  const feeUsdt = notionalUsdt * plan.feeRate;
  const marginUsdt =
    plan.config.tradingMode === TradingMode.SPOT
      ? notionalUsdt
      : notionalUsdt / plan.leverage;
  const averaging = plan.watch.enabled
    ? reserve.state.build({
        direction: plan.direction,
        baseMarginUsdt: marginUsdt,
        entryLevel: plan.entryLevel,
        reserveLevels: plan.watch.reserveLevels,
        maxNextLevels: plan.watch.maxNextLevels,
        pctAlloc: plan.watch.pctAlloc,
      })
    : createEmptyAveragingState(plan.entryLevel, marginUsdt);

  const position: Position = {
    account: decision.accountSlug,
    symbol: decision.symbol.toUpperCase(),
    executionMode: fill.executionMode,
    tradingMode: plan.config.tradingMode,
    direction: plan.direction,
    opened: {
      t: fill.t,
      vPoint: {
        id: plan.signal.id,
        lvl: plan.entryLevel,
        maxDownPct: plan.signal.maxDownPct,
        maxUpPct: plan.signal.maxUpPct,
      },
      reason: decision.trading ? "MANUAL" : "COMMON",
      source: decision.trading
        ? "MANUAL"
        : context.state.config.runtime.entrySignalBypass
          ? "BYPASS"
          : undefined,
      message: fill.message ?? decision.message,
      price: fill.price,
    },
    exposure: {
      averageEntryPrice: fill.price,
      quantity: fill.quantity,
      notionalUsdt,
      marginUsdt,
      leverage: plan.leverage,
    },
    fees: {
      entryUsdt: feeUsdt,
      estimatedExitUsdt: notionalUsdt * plan.feeRate,
    },
    strategy: {
      entry: {
        engine: plan.config.decisionEngineVersion,
      },
      averaging,
    },
    pnl: {
      currentValueUsdt: marginUsdt,
      history: [{ t: fill.t, pct: 0, usdt: 0 }],
      markPrice: fill.price,
      maxDownPct: 0,
      maxDownUsdt: 0,
      maxUpPct: 0,
      maxUpUsdt: 0,
      netPct: 0,
      netUsdt: 0,
    },
  };
  // BOTH:MANUAL_POSITION_OWN_CONFIG — the operator's config travels with the
  // position, so exits and averaging never read the account's.
  if (decision.trading) {
    position.origin = "manual";
    position.trading = decision.trading;
  }

  if (context.state.mode === "backtest") {
    systemLog.info(
      `ENTRY ${position.symbol} ${position.direction} ` +
        `${format.timeForLog(position.opened.t)} | ` +
        `margin $${position.exposure.marginUsdt.toFixed(2)} | ` +
        `${format.vPointForLog(position.opened.vPoint)}`,
    );
  }

  return position;
}

/** The entry fill result — simulated or live — plus the gate reason when
 * the entry was skipped instead of executed. */
export interface EntryExecutionResult {
  blockReason?: string;
  position: Position | null;
}

/**
 * Executes a simulated entry fill like `execute`, also reporting which gate
 * stopped the entry when no position is produced.
 */
function executeWithReason(
  context: RuntimeContext,
  decision: RuntimeEntryDecision,
): EntryExecutionResult {
  const attempt = planAttempt(context, decision);
  if (!attempt.plan) {
    return { blockReason: attempt.blockReason, position: null };
  }

  const position = applyFill(context, decision, attempt.plan, {
    executionMode: "sandbox",
    price: attempt.plan.markPrice,
    quantity: attempt.plan.preferredQuantity,
    t: context.state.currentTime,
  });

  return {
    blockReason: position
      ? undefined
      : `Executed entry fill for ${decision.symbol.toUpperCase()} produced ` +
        "an invalid position.",
    position,
  };
}

/** Executes a simulated entry fill and returns the new open position. */
function execute(
  context: RuntimeContext,
  decision: RuntimeEntryDecision,
): Position | null {
  return executeWithReason(context, decision).position;
}

const entryAction = {
  applyFill,
  execute,
  executeWithReason,
  funding: {
    calculate: calculateEntryFundingPlan,
    requestedMargin: resolveRequestedEntryMargin,
  },
  plan: buildPlan,
  planAttempt,
} as const;

export default entryAction;
