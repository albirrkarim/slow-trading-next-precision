import { resolveVolatilityThreshold } from "@/lib/system/constants";
import autoRemove from "@/lib/system/trading/auto-remove";
import runtimeDailyPnlLimit from "@/lib/system/trading/daily-pnl-limit";
import type { RuntimeAccountConfig } from "@/lib/system/runtime";
import type {
  RuntimeContext,
  RuntimeEngineState,
  RuntimeEntryCandidate,
} from "../types";

/**
 * Fraction of `VOLATILITY_THRESHOLD` at which a tracked vPoint excursion is
 * treated as a forming counter-point for entry blocking. Settles the
 * just-below-threshold slip: excursions are running maxima, so a point at
 * 90% is likely to reach 100% on the next mark-price refresh.
 */
const FORMING_EXCURSION_RATIO = 0.9;

/** Resolves today's accumulated closed-trade PnL, resetting on UTC rollover. */
function resolveDailyPnlUsdt(state: RuntimeEngineState): number {
  const day = runtimeDailyPnlLimit.period.getCurrentUtc(
    state.currentTime,
  ).day;
  return state.dailyPnlDay === day ? (state.dailyPnlUsdt ?? 0) : 0;
}

/**
 * Adds one closed trade's net USDT PnL to the state accumulator; called once
 * per close from the shared exit path so every environment counts closes
 * identically.
 */
function recordClosedPnlUsdt(
  state: RuntimeEngineState,
  netUsdt?: number,
): void {
  if (!Number.isFinite(netUsdt)) return;
  const day = runtimeDailyPnlLimit.period.getCurrentUtc(
    state.currentTime,
  ).day;
  if (state.dailyPnlDay !== day) {
    state.dailyPnlDay = day;
    state.dailyPnlUsdt = 0;
  }
  state.dailyPnlUsdt = (state.dailyPnlUsdt ?? 0) + (netUsdt ?? 0);
}

/**
 * BOTH:MANUAL_POSITION_OWN_CONFIG — an operator entry from /live carries its
 * own Trading config. It keeps every protective rule (slots, coin list,
 * minimum price, daily-PnL stop) but is exempt from the two rules that only
 * describe automatic signals: the account's New entries switch and the
 * forming-counter-vPoint veto.
 */
function isOperatorPosition(decision: RuntimeEntryCandidate): boolean {
  return decision.type === "entry" && Boolean(decision.manual && decision.trading);
}

/**
 * Per-attempt slot inventory — candidates execute one at a time and
 * `state.openPositions` mutates between attempts, so same-symbol dedupe and
 * max-open are re-verified inside the gate (before the manual bypass in
 * `policy`, since slot limits hold for forced entries too). Returns why the
 * slot is unavailable, or undefined when it is free.
 */
function capacityReason(
  decision: RuntimeEntryCandidate,
  context: RuntimeContext,
  account: RuntimeAccountConfig,
): string | undefined {
  const openPositions = context.state.openPositions.filter(
    (position) =>
      position.account === decision.accountSlug && !position.closed,
  );
  if (
    openPositions.some(
      (position) => position.symbol.toUpperCase() === decision.symbol,
    )
  ) {
    return `${account.name} already has an open ${decision.symbol} position.`;
  }
  const maximum = Math.max(
    0,
    Math.floor(Number(account.trading.maxOpenPositions) || 0),
  );
  if (maximum > 0 && openPositions.length >= maximum) {
    return `${account.name} already holds its maximum of ${maximum} open positions.`;
  }
  return undefined;
}

/**
 * Slot gate as a boolean. Exposed separately so a strategy gate replaces
 * it — e.g. `both` dedupes by pair role and counts pairs — while still
 * composing `policy`.
 */
function capacity(
  decision: RuntimeEntryCandidate,
  context: RuntimeContext,
  account: RuntimeAccountConfig,
): boolean {
  return capacityReason(decision, context, account) === undefined;
}

/**
 * Shared entry policy — symbol catalog, minimum price, stale-signal veto,
 * manual bypass, auto-entry toggle, entry cutoff, daily-PnL stop. Returns
 * why the entry is refused, or undefined when it may proceed.
 */
function policyReason(
  decision: RuntimeEntryCandidate,
  context: RuntimeContext,
): string | undefined {
  const state = context.state;
  const operatorPosition = isOperatorPosition(decision);

  // BOTH:AUTO_REMOVE_CONFIGURED_SYMBOL_GUARD /
  // BOTH:BLOCK_ENTRY_BELOW_AUTO_REMOVE_MIN_PRICE — the management stage keeps
  // `state.config.management` in sync, so the gate reads the live symbols and
  // minimum price from state. Both checks also block forced entries.
  const symbol = autoRemove.symbol.normalize(decision.symbol);
  if (
    !state.config.management.symbols
      .map(autoRemove.symbol.normalize)
      .includes(symbol)
  ) {
    return `${symbol} is not in the configured Symbols list.`;
  }
  if (
    autoRemove.price.isBelowMinimum({
      minimumPrice: state.config.runtime.autoRemoveSymbolMinPrice,
      price: state.markPriceMap[symbol]?.price,
    })
  ) {
    return `${symbol} trades below the configured minimum price.`;
  }

  // BOTH:BLOCK_ENTRY_VPOINT_MIGHT_FORMED — when the latest vPoint's tracked
  // excursion nears VOLATILITY_THRESHOLD, the detector's counter-sequence is
  // about to activate: a new opposite point is forming but not yet emitted,
  // so the signal this entry rests on is stale. Excursions are running
  // maxima, so a point at 90% of the threshold is very likely to cross it on
  // a later refresh — the guard blocks early instead of slipping an entry in
  // right before the counter emits. Blocks forced entries too; an operator
  // position does not rest on the vPoint signal, so it is exempt.
  const latestPoint = state.vPointsMap[symbol]?.at(-1);
  if (
    !operatorPosition &&
    latestPoint &&
    Math.max(latestPoint.maxUpPct ?? 0, latestPoint.maxDownPct ?? 0) >=
      resolveVolatilityThreshold(state.config.management) *
        FORMING_EXCURSION_RATIO
  ) {
    return `A counter volatility point is forming on ${symbol}.`;
  }

  if (decision.manual && !operatorPosition) return undefined;
  if (!operatorPosition) {
    if (!state.config.runtime.autoEntryEnabled) {
      return "Automatic entry is turned off.";
    }

    // BTEST:STOP_AUTO_ENTRY_BEFORE_END — environments bound the entry window
    // by seeding `state.entryCutoffTime`; unset means no cutoff.
    if (
      state.entryCutoffTime !== undefined &&
      state.currentTime >= state.entryCutoffTime
    ) {
      return "The entry window has closed.";
    }
  }

  // BOTH:AUTO_ENTRY_DAILY_PNL_LIMIT_USDT — the engine accumulates closed
  // trade PnL on `state.dailyPnlUsdt`; production additionally refreshes it
  // from the combined live+sandbox persisted read each management cycle.
  // An operator position counts toward the same stop.
  const dailyPnl = runtimeDailyPnlLimit.guard.evaluatePnl({
    currentTimeMs: state.currentTime,
    pnlUsdt: resolveDailyPnlUsdt(state),
    thresholdUsdt: state.config.runtime.autoEntryDailyPnlLimitUSDT,
  });
  return dailyPnl.reached
    ? `Today's PnL ${dailyPnl.pnlUsdt.toFixed(2)} USDT reached the daily stop of ` +
        `${dailyPnl.thresholdUsdt.toFixed(2)} USDT.`
    : undefined;
}

/**
 * Policy gate as a boolean. Exposed separately so a strategy gate keeps it
 * while replacing `capacity`.
 */
function policy(
  decision: RuntimeEntryCandidate,
  context: RuntimeContext,
): boolean {
  return policyReason(decision, context) === undefined;
}

/**
 * Why the entry-family gate refuses a candidate, or undefined when it
 * passes. Evaluated after the common checks in `guard/index.ts` (account
 * exists, runner toggle, exit branch, black-swan flag). Veto order mirrors
 * the original production `isActionAllowed`.
 */
function reason(
  decision: RuntimeEntryCandidate,
  context: RuntimeContext,
  account: RuntimeAccountConfig,
): string | undefined {
  if (!account.enabled && !isOperatorPosition(decision)) {
    return `New entries are turned off for ${account.name}.`;
  }
  return (
    capacityReason(decision, context, account) ??
    policyReason(decision, context)
  );
}

/** Entry-family gate as a boolean. */
function allows(
  decision: RuntimeEntryCandidate,
  context: RuntimeContext,
  account: RuntimeAccountConfig,
): boolean {
  return reason(decision, context, account) === undefined;
}

const entry = {
  allows,
  capacity,
  isOperatorPosition,
  policy,
  reason,
  dailyPnl: {
    recordClose: recordClosedPnlUsdt,
    resolve: resolveDailyPnlUsdt,
  },
} as const;

export default entry;
