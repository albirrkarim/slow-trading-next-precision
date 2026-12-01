import { TradingMode } from "@/lib/exchange/types";
import type { EntryRecommendation, Position } from "@/lib/system/trading";
import tradingEntry from "@/lib/system/trading/entry";
import entryAction from "@/lib/system/trading/entry-action";
import manualPosition, {
  type ManualPositionRequest,
} from "@/lib/system/trading/manual-position";
import guard from "../guard";
import type {
  RuntimeContext,
  RuntimeEntryDecision,
} from "../types";
import entryMonitoring from "./entry";
import positionMonitoring from "./position";
import stages from "./stages";

/** Operator-forced entry scope: one account plus its symbols. */
export interface RuntimeManualEntryScope {
  accountSlug: string;
  symbols: string[];
}

/** Operator-forced exit scope: symbols, optionally narrowed to one account. */
export interface RuntimeManualExitScope {
  accountSlug?: string;
  symbols: string[];
  /**
   * Trade direction restriction — hedge-mode pair legs share account and
   * symbol, so one leg is targeted by direction; omitted keeps the old
   * "every direction on the symbol" behavior.
   */
  direction?: "LONG" | "SHORT";
}

export interface RuntimeManualPassParams {
  /** Forced entries; each bypasses the auto-entry gate (still level-gated). */
  forceEntries?: RuntimeManualEntryScope[];
  /** Forced exits; each flags `control.forceExit` then monitors the position. */
  forceExits?: RuntimeManualExitScope[];
  /** Operator positions from /live, each with its own Trading config. */
  openPositions?: ManualPositionRequest[];
  /**
   * Evaluate `openPositions` without executing: the pass refreshes market
   * state, reports what each request would do, and changes nothing else.
   */
  dryRun?: boolean;
  /** Skip the default entry-capture stage of the pass. */
  disableEntry?: boolean;
  /** Relax the forced-entry level gate to any non-neutral latest point. */
  bypass?: boolean;
}

export interface RuntimeManualEntryOutcome {
  accountSlug: string;
  executed: boolean;
  message?: string;
  symbol: string;
}

export interface RuntimeManualExitOutcome {
  accountSlug: string;
  closed: boolean;
  message?: string;
  symbol: string;
}

/** What one operator request did, or would do in a dry run. */
export interface RuntimeManualOpenOutcome {
  accountSlug: string;
  symbol: string;
  executed: boolean;
  /** Why the request was refused; absent when it filled or would fill. */
  blockReason?: string;
  /** The opened position (executed), absent otherwise. */
  position?: Position;
  /** Sizing the shared entry plan resolved for the request. */
  estimate?: {
    feeUsdt: number;
    leverage: number;
    marginUsdt: number;
    markPrice: number;
    notionalUsdt: number;
    reserveUsdt: number;
    spendableAfterUsdt: number;
    spendableUsdt: number;
    /** The vPoint the averaging ladder hangs on, and its entry level. */
    vPoint: { id: string; lvl: number };
  };
}

export interface RuntimeManualPassResult {
  entries: RuntimeManualEntryOutcome[];
  exits: RuntimeManualExitOutcome[];
  /** Outcomes of `openPositions`, in request order. */
  opened: RuntimeManualOpenOutcome[];
  /** Open positions present when the monitoring stages ran. */
  monitored: number;
  ranAt: number;
}

function normalizeSymbol(symbol: string): string {
  return String(symbol || "").trim().toUpperCase();
}

/** Resolves the account's entry-level range for non-bypassed manual entries. */
function entryLevelBounds(accountSlug: string, context: RuntimeContext) {
  const trading = context.state.config.accounts.find(
    (account) => account.slug === accountSlug,
  )?.trading;
  return {
    min: tradingEntry.threshold.resolve(trading?.minEntryAbsLevel),
    max: tradingEntry.threshold.resolveMax(trading?.maxEntryAbsLevel),
  };
}

/**
 * Builds an operator-forced entry decision from the symbol's latest volatility
 * point, or returns the skip reason when the symbol cannot be entered.
 */
function buildForcedEntryDecision(
  context: RuntimeContext,
  accountSlug: string,
  symbol: string,
  bypass?: boolean,
): RuntimeEntryDecision | string {
  const account = context.state.config.accounts.find(
    (item) => item.slug === accountSlug,
  );
  if (!account) return `Account ${accountSlug} not found`;
  if (!account.enabled) {
    return `Account ${accountSlug} is disabled for new entries`;
  }

  const hasOpenPosition = context.state.openPositions.some(
    (position) =>
      position.account === accountSlug &&
      !position.closed &&
      position.symbol.toUpperCase() === symbol,
  );
  if (hasOpenPosition) {
    return `Open position already exists for ${symbol}`;
  }

  const lastPoint = context.state.vPointsMap[symbol]?.at(-1);
  if (!lastPoint) return `No volatility point available for ${symbol}`;

  const { min, max } = entryLevelBounds(accountSlug, context);
  const level = Number(lastPoint.lvl);
  if (!Number.isFinite(level) || (bypass && level === 0)) {
    return `Latest ${symbol} volatility point is neutral`;
  }
  if (!bypass && min !== undefined && Math.abs(level) < min) {
    return `Latest ${symbol} volatility level ${lastPoint.lvl} below minimum ${min}`;
  }
  if (!bypass && max !== undefined && Math.abs(level) > max) {
    return `Latest ${symbol} volatility level ${lastPoint.lvl} above maximum ${max}`;
  }

  if (
    context.state.config.management.tradingMode === TradingMode.SPOT &&
    lastPoint.l !== "B"
  ) {
    return `Spot mode cannot take ${lastPoint.l} signals`;
  }

  const entrySignal: EntryRecommendation = {
    ...lastPoint,
    amountProbab: 1,
    maxLeverage: 2,
    message: `manual${bypass ? " bypass" : ""} entry by operator`,
    symbol,
  };

  return {
    accountSlug,
    direction: lastPoint.l === "B" ? "LONG" : "SHORT",
    entrySignal,
    manual: true,
    message: entrySignal.message,
    symbol,
    type: "entry",
  };
}

/**
 * Evaluates, and unless `dryRun` executes, one operator position from /live.
 * The request becomes a normal entry decision: same guard, same entry plan,
 * same commit — only its Trading config is its own.
 */
async function openManualPosition(
  context: RuntimeContext,
  request: ManualPositionRequest,
  dryRun: boolean,
): Promise<RuntimeManualOpenOutcome> {
  const outcome: RuntimeManualOpenOutcome = {
    accountSlug: request.accountSlug,
    executed: false,
    symbol: normalizeSymbol(request.symbol).replace(/_?USDT$/, ""),
  };
  // PROD:MANUAL_POSITION_FROM_LIVE
  const decision = manualPosition.decide(context, request);
  if (typeof decision === "string") {
    return { ...outcome, blockReason: decision };
  }

  const activeGuard = context.strategy?.guard ?? guard;
  const refused =
    guard.explain(decision, context) ??
    (activeGuard.allows(decision, context)
      ? undefined
      : "The active strategy does not allow this entry.");
  const attempt = refused ? undefined : entryAction.planAttempt(context, decision);
  const plan = attempt?.plan;
  const estimate = plan
    ? {
        feeUsdt: plan.fundingPlan.estimatedFeeUsdt,
        leverage: plan.leverage,
        marginUsdt: plan.fundingPlan.estimatedMarginUsdt,
        markPrice: plan.markPrice,
        notionalUsdt: plan.fundingPlan.availableNotionalUsdt,
        reserveUsdt: plan.fundingPlan.reserveBudgetUsdt,
        spendableAfterUsdt: plan.fundingPlan.spendableAfterEntryUsdt,
        spendableUsdt: plan.fundingPlan.spendableUsdt,
        vPoint: { id: decision.entrySignal.id, lvl: plan.entryLevel },
      }
    : undefined;
  let blockReason =
    refused ?? (plan ? undefined : (attempt?.blockReason ?? "Entry could not be planned."));
  // PROD:ACTION_REFUSAL_REASON — the environment's own check (coin list,
  // minimum price, Black Swan re-read) is asked here too, so the form's
  // preview and the result both name what would turn the entry down.
  if (!blockReason && !(await (context.adapter.onActionEnvGuard?.(decision, context) ?? true))) {
    blockReason = decision.blockReason ?? "The engine's environment check refused this entry.";
  }
  if (blockReason || dryRun) return { ...outcome, blockReason, estimate };

  const filled = await entryMonitoring.executeDecision(context, decision);
  const position = filled?.[0];
  if (!position) {
    return {
      ...outcome,
      blockReason: decision.blockReason ?? "The order was not filled.",
      estimate,
    };
  }
  if (request.notes?.trim()) position.notes = request.notes.trim();
  await context.adapter.onStateChange?.(context, position.account);
  return { ...outcome, estimate, executed: true, position };
}

/**
 * Runs one operator-initiated pass over the shared runtime context: refreshes
 * market state, applies forced exits, runs both monitoring stages regardless
 * of their schedule, executes forced entries, then the default entry capture.
 */
async function run(
  context: RuntimeContext,
  params: RuntimeManualPassParams = {},
): Promise<RuntimeManualPassResult> {
  context.state.currentTime = context.adapter.clock.now();
  await context.helper.market.updateMarkPrice();
  await context.helper.market.updateVPointsMap();
  // Feature-scoped inputs (e.g. the VWAP fold) refresh through the feature
  // hook so gates see current values in the entry capture below.
  await context.adapter.onFeatureUpdate?.(context);

  const result: RuntimeManualPassResult = {
    entries: [],
    exits: [],
    monitored: 0,
    opened: [],
    ranAt: context.state.currentTime,
  };

  // A dry run only answers "what would this request do": no exits, no
  // monitoring, no entries.
  if (params.dryRun) {
    for (const request of params.openPositions ?? []) {
      result.opened.push(await openManualPosition(context, request, true));
    }
    return result;
  }

  // 1. Forced exits first: operator intent releases margin before anything
  // else in the pass can consume it.
  for (const scope of params.forceExits ?? []) {
    const symbols = new Set(scope.symbols.map(normalizeSymbol));
    for (const position of [...context.state.openPositions]) {
      if (position.closed) continue;
      if (scope.accountSlug && position.account !== scope.accountSlug) {
        continue;
      }
      if (!symbols.has(position.symbol.toUpperCase())) continue;
      if (scope.direction && position.direction !== scope.direction) {
        continue;
      }

      position.control = {
        ...position.control,
        forceExit: { reason: "manual api" },
      };
      await positionMonitoring.monitor(context, position);
      result.exits.push({
        accountSlug: position.account,
        closed: !context.state.openPositions.includes(position),
        symbol: position.symbol.toUpperCase(),
      });
    }
  }

  // 2. Monitoring stages run unconditionally; the per-position lastUpdated
  // guard inside each stage still dedupes positions handled by forced exits.
  result.monitored = context.state.openPositions.length;
  await stages.standard(context);
  await stages.speedup(context);

  // 3. Forced entries: same decision → strategy → action → bookkeeping path
  // as the default capture, marked manual so the adapter bypasses the
  // auto-entry gate for an explicit operator request.
  for (const scope of params.forceEntries ?? []) {
    for (const rawSymbol of scope.symbols) {
      const symbol = normalizeSymbol(rawSymbol);
      if (!symbol) continue;
      const decision = buildForcedEntryDecision(
        context,
        scope.accountSlug,
        symbol,
        params.bypass,
      );
      if (typeof decision === "string") {
        result.entries.push({
          accountSlug: scope.accountSlug,
          executed: false,
          message: decision,
          symbol,
        });
        continue;
      }

      // A pair strategy reshapes the forced single entry into its
      // candidate form (e.g. an atomic MAIN + COUNTER pairEntry); a
      // skip-reason string means the strategy cannot take it.
      const candidate =
        context.strategy?.decisions?.entry?.shape?.(context, decision) ??
        decision;
      if (typeof candidate === "string") {
        result.entries.push({
          accountSlug: scope.accountSlug,
          executed: false,
          message: candidate,
          symbol,
        });
        continue;
      }

      const filled = await entryMonitoring.executeDecision(
        context,
        candidate,
      );
      result.entries.push({
        accountSlug: scope.accountSlug,
        executed: Boolean(filled?.length),
        message: filled?.length ? candidate.message : "Entry action declined",
        symbol,
      });
    }
  }

  // 4. Operator positions from /live.
  for (const request of params.openPositions ?? []) {
    result.opened.push(await openManualPosition(context, request, false));
  }

  // 5. Default entry capture, unless the caller only wanted monitoring/exits.
  if (!params.disableEntry) {
    await entryMonitoring.capture(context);
  }

  return result;
}

const manual = {
  run,
} as const;

export default manual;
export { run };
