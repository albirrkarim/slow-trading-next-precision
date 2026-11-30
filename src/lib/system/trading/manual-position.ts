import type {
  RuntimeContext,
  RuntimeEntryDecision,
} from "@/lib/precision/types";
import { TradingMode } from "@/lib/exchange/types";
import type { RuntimeAccountTradingConfig } from "../runtime";
import type { VolatilityPoint } from "../types";

import levelBasedPctDriftStopLoss from "./level-based-pct-drift-stop-loss";
import planExit from "./plan-exit";
import postAverageRescue from "./post-average-rescue";
import postAverageStopLoss from "./post-average-stop-loss";
import reserve from "./reserve";
import type {
  EntryRecommendation,
  Position,
  PositionDirection,
  PositionPlan,
} from "./types";

// BOTH:MANUAL_POSITION_OWN_CONFIG — a position the operator opens from /live
// carries its own Trading config. The engine sizes, exits, and averages it
// from that config and ignores the account's Trading config for it.

const MAX_LEVERAGE = 125;

/**
 * Account Trading fields that only decide whether and how an automatic
 * entry happens. They mean nothing on an open position, so they are not
 * frozen onto it.
 */
const ENTRY_ONLY_FIELDS = [
  "entryLegs",
  "lateEntryVPointPriceDriftEnabled",
  "lateEntryVPointPriceDriftPct",
  "maxEntryAbsLevel",
  "maxLeverage",
  "maxOpenPositions",
  "minEntryAbsLevel",
] as const satisfies readonly (keyof RuntimeAccountTradingConfig)[];

/** One operator request to open a position from /live. */
export interface ManualPositionRequest {
  accountSlug: string;
  /** Base symbol, e.g. `SOL`. */
  symbol: string;
  direction: PositionDirection;
  /** Margin to commit, USDT. */
  marginUsdt: number;
  leverage: number;
  /**
   * TP price, SL price and timeout drawn on the chart, `tpRetracePct` for a
   * retrace line that many percent from the fill price, and `coins` rules
   * that close on a tracked coin's volatility points; each optional.
   */
  plan?: PositionPlan;
  /** Close on the next volatility point the coin prints, top or bottom. */
  exitOnNextVPoint?: boolean;
  /** The account's Trading config as edited in the entry form. */
  trading: RuntimeAccountTradingConfig;
  /** Operator note saved on the position. */
  notes?: string;
}

function normalizeSymbol(symbol: unknown): string {
  return String(symbol ?? "").trim().toUpperCase().replace(/_?USDT$/, "");
}

/**
 * The Trading config a manual position keeps for its whole life: the form's
 * config without entry-only fields, with the chosen leverage and margin
 * written in as exact values so sizing follows the operator, not a cap.
 */
function configForPosition(
  request: Pick<ManualPositionRequest, "leverage" | "marginUsdt" | "trading">,
): RuntimeAccountTradingConfig {
  const config = structuredClone(request.trading) as unknown as Record<string, unknown>;
  for (const field of ENTRY_ONLY_FIELDS) delete config[field];
  for (const [key, value] of Object.entries(config)) {
    if (value === undefined || value === null) delete config[key];
  }
  return {
    ...(config as unknown as RuntimeAccountTradingConfig),
    exactLeverage: Math.floor(request.leverage),
    maxEntryMargin: request.marginUsdt,
    maxEntryMarginPct: 0,
    notes: "",
  };
}

/**
 * BOTH:MANUAL_POSITION_PLAN_ONLY — the Trading config a manual position
 * starts from: averaging off and every exit rule set to the value that
 * means "off", so the position runs on its plan alone until the operator
 * turns rules on one by one. Sizing and averaging parameters keep the
 * account's values; they only matter once averaging is switched on.
 */
function configDefaults(
  trading: RuntimeAccountTradingConfig,
): RuntimeAccountTradingConfig {
  const account = structuredClone(trading);
  return {
    ...account,
    enableWatchLogic: false,
    exitOnVPointAbsLevel: 0,
    // The grouped rules keep the account's thresholds (or the defaults), so
    // switching one on starts from something usable.
    levelBasedPctDriftStopLoss: {
      ...levelBasedPctDriftStopLoss.config.normalize(account.levelBasedPctDriftStopLoss),
      enabled: false,
    },
    postAverageRescueExit: {
      ...postAverageRescue.config.normalize(account.postAverageRescueExit),
      enabled: false,
    },
    postAverageStopLoss: {
      ...postAverageStopLoss.config.normalize(account.postAverageStopLoss),
      enabled: false,
    },
    stopLossPercent: 0,
    stopLossUSDT: 0,
    takeProfitPercent: 0,
    useStopLossPlus: false,
    volatilityTargetStopLossPercent: 0,
    volatilityTargetTakeProfitEnabled: false,
  };
}

/** Names of the exit rules a Trading config has switched on, in exit order. */
function activeExitRules(trading: RuntimeAccountTradingConfig): string[] {
  const takeProfit = Number(trading.takeProfitPercent) > 0;
  return [
    Number(trading.exitOnVPointAbsLevel) > 0 && "Exit on vPoint level",
    trading.levelBasedPctDriftStopLoss?.enabled === true && "vPoint drift stop loss",
    // Unset means the engine's 50 USDT default, which is on.
    Number(trading.stopLossUSDT ?? 50) > 0 && "Stop loss USDT",
    Number(trading.stopLossPercent) > 0 && "Stop loss %",
    Number(trading.volatilityTargetStopLossPercent) > 0 && "Target-zone stop loss",
    trading.enableWatchLogic === true && trading.postAverageRescueExit?.enabled !== false && "Post-average rescue",
    trading.enableWatchLogic === true && trading.postAverageStopLoss?.enabled === true && "Post-average stop loss",
    trading.useStopLossPlus !== false && "StopLoss+",
    trading.volatilityTargetTakeProfitEnabled !== false && "Target-zone TP",
    trading.useStopLossPlus === false && takeProfit && "Take profit %",
  ].filter((name): name is string => Boolean(name));
}

/**
 * The Trading config the runtime uses for one open position: the config
 * frozen on a manual position, otherwise the owning account's.
 */
function configOf(
  context: RuntimeContext,
  position: Pick<Position, "account" | "trading">,
): RuntimeAccountTradingConfig {
  return position.trading ?? context.helper.getAccountConfig(position.account);
}

/**
 * The volatility point a manual position hangs its averaging ladder on.
 * The coin's latest point is used when it sits on the adverse side of the
 * trade (a bottom for LONG, a top for SHORT): later, deeper points on that
 * side are the averaging steps. Otherwise the position starts a fresh
 * ladder at level 0 under its own id, and no stored point is consumed.
 */
function anchor(params: {
  direction: PositionDirection;
  latestPoint?: VolatilityPoint;
  price: number;
  symbol: string;
  t: number;
}): VolatilityPoint {
  const { latestPoint } = params;
  const adverseLabel = params.direction === "LONG" ? "B" : "T";
  if (
    latestPoint &&
    latestPoint.l === adverseLabel &&
    Number.isFinite(Number(latestPoint.lvl))
  ) {
    return latestPoint;
  }
  return {
    id: `M_${params.symbol}_${params.t}`,
    l: adverseLabel,
    lvl: 0,
    p: params.price,
    pct: 0,
    t: params.t,
  } as VolatilityPoint;
}

/** Why the request itself is malformed, or undefined when it can be evaluated. */
function invalidReason(
  request: ManualPositionRequest,
  context: Pick<RuntimeContext, "state">,
): string | undefined {
  const symbol = normalizeSymbol(request.symbol);
  if (!symbol) return "Symbol is required.";
  if (request.direction !== "LONG" && request.direction !== "SHORT") {
    return "Direction must be LONG or SHORT.";
  }
  if (
    context.state.config.management.tradingMode === TradingMode.SPOT &&
    request.direction !== "LONG"
  ) {
    return "Spot mode can only open LONG positions.";
  }
  const minimum = reserve.constants.minimalUsdtToTrade;
  if (!Number.isFinite(request.marginUsdt) || request.marginUsdt < minimum) {
    return `Margin must be at least ${minimum} USDT.`;
  }
  if (
    !Number.isFinite(request.leverage) ||
    request.leverage < 1 ||
    request.leverage > MAX_LEVERAGE
  ) {
    return `Leverage must be between 1 and ${MAX_LEVERAGE}.`;
  }
  if (!request.trading || typeof request.trading !== "object") {
    return "Trading config is required.";
  }

  const mark = context.state.markPriceMap[symbol]?.price;
  if (!Number.isFinite(mark) || !(Number(mark) > 0)) {
    return `No price available for ${symbol} yet.`;
  }
  return planExit.invalidReason({
    coinPoints: (coin) => context.state.vPointsMap[coin],
    direction: request.direction,
    now: context.state.currentTime,
    plan: request.plan,
    price: mark!,
  });
}

/**
 * Builds the engine entry decision for an operator request, or returns why
 * the request is malformed. The decision then passes the shared guard and
 * the shared entry plan like any other entry.
 */
function decide(
  context: RuntimeContext,
  request: ManualPositionRequest,
): RuntimeEntryDecision | string {
  const invalid = invalidReason(request, context);
  if (invalid) return invalid;

  const symbol = normalizeSymbol(request.symbol);
  const latestPoint = context.state.vPointsMap[symbol]?.at(-1);
  const point = anchor({
    direction: request.direction,
    latestPoint,
    price: context.state.markPriceMap[symbol].price,
    symbol,
    t: context.state.currentTime,
  });
  const leverage = Math.floor(request.leverage);
  const notes = request.notes?.trim();
  const message = `manual ${request.direction} from /live${notes ? `: ${notes}` : ""}`;
  const entrySignal: EntryRecommendation = {
    ...point,
    amountProbab: 1,
    investAmount: request.marginUsdt,
    maxLeverage: leverage,
    message,
    symbol,
  };

  return {
    accountSlug: request.accountSlug,
    direction: request.direction,
    entrySignal,
    manual: true,
    message,
    plan: planExit.normalize({
      ...request.plan,
      // BOTH:PLAN_COIN_EXIT — "new" on another coin also counts from now.
      coins: planExit.coins.stamp({ points: (coin) => context.state.vPointsMap[coin], rules: request.plan?.coins }),
      // BOTH:STRATEGY_PLAN_EXIT — "next" means newer than what exists now. A
      // pivot is stamped with its extreme's time, so the marker is the latest
      // existing pivot, not the entry time; 1 when the coin has no point yet.
      vp: request.exitOnNextVPoint ? (latestPoint?.t ?? 1) : undefined,
    }),
    symbol,
    trading: configForPosition(request),
    type: "entry",
  };
}

const manualPosition = {
  anchor,
  config: {
    activeExitRules,
    defaults: configDefaults,
    forPosition: configForPosition,
    of: configOf,
  },
  decide,
  invalidReason,
} as const;

export default manualPosition;
