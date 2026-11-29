/**
 * Changing the rules of a position that is already open: its own Trading
 * config (averaging and exit rules) and the "close on the next volatility
 * point" exit. Exit rules are read on every monitoring pass, so they need
 * no bookkeeping. Averaging does: the steps still waiting are rebuilt from
 * the new settings and the reserve they hold changes with them. Pure; the
 * caller applies the result inside the engine's serialized pass.
 */
import type { RuntimeAccountTradingConfig } from "../runtime";

import manualPosition from "./manual-position";
import planExit from "./plan-exit";
import reserve from "./reserve";
import type { Position, PositionAveragingState, PositionPlan } from "./types";

// PROD:MANUAL_POSITION_RULES_EDIT

/** The averaging settings that shape the ladder; a change in any of them rebuilds it. */
function ladderSettings(trading: RuntimeAccountTradingConfig) {
  const levels = Math.max(0, Math.floor(trading.watchReserveLevels ?? 2));
  return {
    // The entry builds a ladder unless averaging is switched off, so this reads it the same way.
    on: trading.enableWatchLogic !== false,
    levels,
    max: Math.max(levels, Math.floor(trading.watchMaxNextAveragingLevels ?? levels)),
    pct: trading.watchReservePctAlloc ?? 2,
  };
}

/**
 * The position's averaging ladder under `trading`: fills that already
 * happened are kept, and the steps still waiting are replaced. New steps
 * continue from the last handled level and size from the margin the
 * position holds now, exactly as the entry sized them from the entry
 * margin. Steps already used count against the configured levels. With
 * averaging off no step waits and nothing is reserved.
 */
function rebuildLadder(
  position: Pick<Position, "direction" | "exposure" | "strategy">,
  trading: RuntimeAccountTradingConfig,
): PositionAveragingState {
  const current = position.strategy.averaging;
  const kept = current.steps.filter((step) => step.status === "USED" || step.status === "RELEASED");
  const used = current.steps.filter((step) => step.status === "USED").length;
  const settings = ladderSettings(trading);
  const fresh = settings.on
    ? reserve.state.build({
        baseMarginUsdt: position.exposure.marginUsdt,
        direction: position.direction,
        entryLevel: current.lastHandledLevel,
        maxNextLevels: Math.max(0, settings.max - used),
        pctAlloc: settings.pct,
        reserveLevels: Math.max(0, settings.levels - used),
      })
    : undefined;
  return {
    ...current,
    reservedRemainingMarginUsdt: fresh?.reservedRemainingMarginUsdt ?? 0,
    steps: [...kept, ...(fresh?.steps ?? [])],
  };
}

/** What saving new rules does to a position; nothing is changed here. */
export interface PositionRulesChange {
  /** The config the position keeps from now on. */
  trading: RuntimeAccountTradingConfig;
  /** Its averaging ladder afterwards (the same object when averaging settings did not change). */
  averaging: PositionAveragingState;
  /** Whether the waiting steps were rebuilt. */
  ladderChanged: boolean;
  /** Change of the averaging reserve, USDT: positive takes from spendable, negative gives back. */
  reserveDeltaUsdt: number;
  /** The plan afterwards; undefined when no level remains. */
  plan: PositionPlan | undefined;
}

/**
 * Works out what saving `trading` on an open position changes, or why it
 * cannot be saved. `accountTrading` is what a position without its own
 * config runs under until now. `exitOnNextVPoint` switches that exit: on
 * keeps an existing marker or starts from the latest point, off removes
 * it, undefined leaves it alone.
 */
function change(params: {
  position: Pick<Position, "direction" | "exposure" | "strategy" | "trading">;
  accountTrading: RuntimeAccountTradingConfig;
  trading: RuntimeAccountTradingConfig;
  /** Balance free to reserve, USDT. */
  spendableUsdt: number;
  exitOnNextVPoint?: boolean;
  /** Pivot time (ms) of the coin's latest volatility point, when it has one. */
  latestVPointT?: number;
}): PositionRulesChange | { error: string } {
  const { position } = params;
  const before = position.trading ?? params.accountTrading;
  const current = position.strategy.averaging;
  const trading = manualPosition.config.forPosition({
    leverage: position.exposure.leverage,
    marginUsdt: position.trading?.maxEntryMargin || current.reserveBaseMarginUsdt || position.exposure.marginUsdt,
    trading: params.trading,
  });

  const ladderChanged = JSON.stringify(ladderSettings(before)) !== JSON.stringify(ladderSettings(trading));
  const averaging = ladderChanged ? rebuildLadder(position, trading) : current;
  const reserveDeltaUsdt = reserve.money.roundUsdt(
    averaging.reservedRemainingMarginUsdt - current.reservedRemainingMarginUsdt,
  );
  if (reserveDeltaUsdt > params.spendableUsdt + 1e-6) {
    return {
      error: `Averaging would reserve ${reserveDeltaUsdt.toFixed(2)} USDT more, but only ${Math.max(0, params.spendableUsdt).toFixed(2)} USDT is spendable. Lower the reserved levels or the allocation.`,
    };
  }

  const existing = position.strategy.plan;
  const vp =
    params.exitOnNextVPoint === undefined
      ? existing?.vp
      : params.exitOnNextVPoint
        ? (existing?.vp ?? params.latestVPointT ?? 1)
        : undefined;
  return {
    averaging,
    ladderChanged,
    plan: planExit.normalize({ ...existing, vp }),
    reserveDeltaUsdt,
    trading,
  };
}

const positionRules = { change, ladder: { rebuild: rebuildLadder, settings: ladderSettings } } as const;

export default positionRules;
