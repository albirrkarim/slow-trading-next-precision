import positions from "../utils/positions";
import type { Position } from "@/lib/system/trading";
import manualPosition from "@/lib/system/trading/manual-position";
import planExit from "@/lib/system/trading/plan-exit";

import defaultDecision from "../defaultDecision";
import guard from "../guard";
import type {
  RuntimeAveragingDecision,
  RuntimeContext,
  RuntimeExitDecision,
} from "../types";

function assertMatchingPosition(
  decision: RuntimeAveragingDecision | RuntimeExitDecision,
  position: Position,
): void {
  if (
    position.account !== decision.accountSlug ||
    position.symbol.toUpperCase() !== decision.symbol ||
    position.opened.t !== decision.position.opened.t
  ) {
    throw new Error(
      `${decision.type} action returned a position that does not match ${decision.accountSlug}/${decision.symbol}.`,
    );
  }
}

/** Updates fee-aware PnL and its bounded configured history bucket. */
function updatePnl(context: RuntimeContext, position: Position): void {
  positions.updatePnl(context, position);
}

/** Reclassifies a still-open position for its next monitoring pass. */
function updateMonitoringStage(
  context: RuntimeContext,
  position: Position,
): void {
  positions.updateMonitoringStage(context, position);
}

/**
 * Doing the averaging and exit
 * @param context
 * @param position
 */
async function monitorPosition(context: RuntimeContext, position: Position) {
  // A. Update historical pnl of the position
  updatePnl(context, position);
  // BOTH:PLAN_TP_RETRACE — a check that sees the mark past the plan's TP
  // retrace line on the profit side arms it, on the live position (the exit
  // decision below evaluates a copy) so it is saved with the position.
  const armed = planExit.arm({
    direction: position.direction,
    plan: position.strategy.plan,
    price: context.state.markPriceMap[position.symbol.toUpperCase()]?.price ?? 0,
    t: context.state.currentTime,
  });
  if (armed && armed !== position.strategy.plan) position.strategy.plan = armed;

  // B. Exit
  if (
    context.state.config.runtime.autoExitEnabled ||
    position.control?.forceExit
  ) {
    const didExit = await exit(context, position);
    if (didExit) return;
  }

  // C. Averaging
  // BOTH:MANUAL_POSITION_OWN_CONFIG
  const accountConfig = manualPosition.config.of(context, position);
  let monitoredPosition = position;
  if (accountConfig.enableWatchLogic) {
    monitoredPosition = (await averaging(context, position)) ?? position;
  }

  // D. Decide goes to speedup stage or back to standard stage vice versa
  updateMonitoringStage(context, monitoredPosition);

  // E. telling outside to adapter onStateChange, because of the pnl history and last update
  // should be updated to the storage.
  await context.adapter.onStateChange?.(context, monitoredPosition.account);
}

async function averaging(
  context: RuntimeContext,
  position: Position,
): Promise<Position | null> {
  // A. Build the shared default averaging decision from the current runtime
  // snapshot. This does not mutate the open position.
  // context.state.config
  // context.state.markPriceMap
  // context.state.vPointsMap
  // find existing function that doing that or maybe we create it inside the
  // src/lib/precision/defaultDecision
  const producer =
    context.strategy?.decisions?.averaging ?? defaultDecision.averaging;
  const decision = await producer.find(context, position);
  if (!decision) return null;

  // B. Active guard (strategy override or shared default), then the
  // adapter's optional env-specific extension before any position or
  // balance mutation occurs.
  const activeGuard = context.strategy?.guard ?? guard;
  if (!activeGuard.allows(decision, context)) return null;
  if (
    !(await (context.adapter.onActionEnvGuard?.(decision, context) ?? true))
  ) {
    return null;
  }

  // C. Ask the environment adapter to execute the averaging action.
  // Backtest/sandbox adapters simulate the fill; a live adapter submits it.
  // context.adapter.onAction
  const marginBefore = position.exposure.marginUsdt;
  const feeBefore = position.fees.entryUsdt;
  const reservedBefore =
    position.strategy.averaging.reservedRemainingMarginUsdt;
  const updatedPosition = await context.adapter.onAction(decision, context);
  if (!updatedPosition) {
    await context.strategy?.onActionResult?.("failed", decision, null, context);
    return null;
  }
  assertMatchingPosition(decision, updatedPosition);
  if (updatedPosition.closed) {
    throw new Error("Averaging action returned a closed position.");
  }

  // D. Replace the previous open-position snapshot with the position that
  // includes the newly executed averaging fill.
  const positionIndex = context.state.openPositions.indexOf(position);
  if (positionIndex < 0) return null;
  context.state.openPositions[positionIndex] = updatedPosition;

  // E. Apply the shared accounting for the incremental margin, fee, and
  // reserve consumed by this averaging execution.
  const balance = context.helper.getAccountBalance(decision.accountSlug);
  const addedMargin = Math.max(
    0,
    updatedPosition.exposure.marginUsdt - marginBefore,
  );
  const addedFee = Math.max(0, updatedPosition.fees.entryUsdt - feeBefore);
  const reservedAfter =
    updatedPosition.strategy.averaging.reservedRemainingMarginUsdt;
  const consumedReserve = Math.max(0, reservedBefore - reservedAfter);
  balance.available = Math.max(0, balance.available - addedMargin - addedFee);
  balance.locked += addedMargin;
  balance.reserved = Math.max(0, balance.reserved - consumedReserve);
  balance.spendable = Math.max(
    0,
    balance.available - balance.reserved - balance.safeHaven,
  );
  balance.total = balance.available + balance.locked;

  // F. Mark the averaging volatility point as used only after the action and
  // accounting have both succeeded.
  // BOTH:AVERAGING_CONSUMES_VOLATILITY_POINT
  positions.markVPointUsed({
    accountSlug: decision.accountSlug,
    markers: decision.vPointUsage,
    recommendation: decision.recommendation,
    volatilityPoints: context.state.vPointsMap[decision.symbol],
  });

  await context.strategy?.onActionResult?.(
    "success",
    decision,
    updatedPosition,
    context,
  );
  await context.adapter.onStateChange?.(context, decision.accountSlug);

  return updatedPosition;
}

async function exit(
  context: RuntimeContext,
  position: Position,
): Promise<boolean> {
  // A. Build the shared default exit decision from the current runtime
  // snapshot. This evaluates a clone and does not close the live position.
  // context.state.config
  // context.state.markPriceMap
  // context.state.vPointsMap
  // find existing function that doing that or maybe we create it inside the
  // src/lib/precision/defaultDecision
  const producer =
    context.strategy?.decisions?.exit ?? defaultDecision.exit;
  const decision = await producer.find(context, position);
  if (!decision) return false;

  // B. Active guard (strategy override or shared default), then the
  // adapter's optional env-specific extension before any position or
  // balance mutation occurs.
  const activeGuard = context.strategy?.guard ?? guard;
  if (!activeGuard.allows(decision, context)) return false;
  if (
    !(await (context.adapter.onActionEnvGuard?.(decision, context) ?? true))
  ) {
    return false;
  }

  // C. Ask the environment adapter to execute the exit action.
  // Backtest/sandbox adapters simulate the close; a live adapter submits it.
  const closedPosition = await context.adapter.onAction(decision, context);
  if (!closedPosition) {
    await context.strategy?.onActionResult?.("failed", decision, null, context);
    return false;
  }
  assertMatchingPosition(decision, closedPosition);
  if (!closedPosition.closed) {
    throw new Error("Exit action returned a position without closed details.");
  }

  // D. Remove the successfully closed position from runtime state and add
  // its realized PnL to the shared daily accumulator the env guard reads.
  const positionIndex = context.state.openPositions.indexOf(position);
  if (positionIndex < 0) return false;
  context.state.openPositions.splice(positionIndex, 1);
  guard.dailyPnl.recordClose(context.state, closedPosition.pnl.netUsdt);

  // E. Release margin and reserve, then rebuild the account balance summary
  // from the realized PnL and returned entry margin.
  const balance = context.helper.getAccountBalance(decision.accountSlug);
  const releasedReserve = Math.max(
    0,
    position.strategy.averaging.reservedRemainingMarginUsdt,
  );
  const returnedUsdt = Math.max(
    0,
    closedPosition.exposure.marginUsdt +
      (closedPosition.pnl.netUsdt ?? 0) +
      closedPosition.fees.entryUsdt,
  );
  balance.available += returnedUsdt;
  balance.locked = Math.max(
    0,
    balance.locked - position.exposure.marginUsdt,
  );
  balance.reserved = Math.max(0, balance.reserved - releasedReserve);
  balance.spendable = Math.max(
    0,
    balance.available - balance.reserved - balance.safeHaven,
  );
  balance.total = balance.available + balance.locked;

  // F. Persist the closed position after the shared state is fully updated;
  // the strategy observes the close via onActionResult before persistence.
  await context.strategy?.onActionResult?.(
    "success",
    decision,
    closedPosition,
    context,
  );
  await context.adapter.onExit(closedPosition, context);

  return true;
}

const position = {
  monitor: monitorPosition,
} as const;

export default position;
