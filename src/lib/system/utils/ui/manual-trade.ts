/**
 * Money view of a manual trade before it is opened: size, fees, result at
 * the plan's TP and SL, reward-to-risk, and which stop the engine would
 * fire first. Pure estimates for the /live entry form; the engine
 * recalculates everything at execution.
 */
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import planExit from "@/lib/system/trading/plan-exit";
import type { PositionDirection } from "@/lib/system/trading/types";

/** Binance futures taker fee, used until the engine reports its own rate. */
const DEFAULT_FEE_RATE = 0.0005;
/** `stopLossUSDT` the exit rules assume when the config leaves it unset. */
const DEFAULT_STOP_LOSS_USDT = 50;

export interface ManualTradeInput {
  direction: PositionDirection;
  /** Expected fill price: the current mark. */
  entry: number;
  marginUsdt: number;
  leverage: number;
  tp?: number;
  sl?: number;
  /** TP retrace line, percent of price from the entry on the profit side. */
  tpRetracePct?: number;
  /** TP retrace line as a price (an open position's); it wins over the percent. */
  tpRetracePrice?: number;
  /** One-way fee as a fraction of notional. */
  feeRate?: number;
  trading?: Pick<RuntimeAccountTradingConfig, "stopLossPercent" | "stopLossUSDT">;
}

export interface ManualTradeEstimate {
  notionalUsdt: number;
  quantity: number;
  /** Entry plus exit fee. */
  feesUsdt: number;
  /** Net result at the TP price, after fees; undefined without a TP. */
  tpUsdt?: number;
  /** Net result at the SL price, after fees (negative); undefined without an SL. */
  slUsdt?: number;
  /** The TP retrace line's price and the net result of closing there; undefined without one. */
  retrace?: { price: number; usdt: number };
  /** tpUsdt / |slUsdt|; undefined unless both exist and the SL is a loss. */
  rr?: number;
  /** Price where an isolated position loses its whole margin (no maintenance margin). */
  liquidation?: number;
  /** Config stop that closes the trade before the SL line is reached. */
  earlierStop?: { rule: "stopLossUSDT" | "stopLossPercent"; price: number; usdt: number };
}

/** +1 when a rising price is in the trade's favor, −1 otherwise. */
function sign(direction: PositionDirection): 1 | -1 {
  return direction === "LONG" ? 1 : -1;
}

/** Net USDT result of closing the whole position at `price`, after both fees. */
function resultAt(input: ManualTradeInput, price: number): number {
  const notional = input.marginUsdt * input.leverage;
  const move = ((price - input.entry) / input.entry) * sign(input.direction);
  return notional * move - notional * (input.feeRate ?? DEFAULT_FEE_RATE) * 2;
}

/** Price at which the net result equals `usdt` (negative for a loss). */
function priceForResult(input: ManualTradeInput, usdt: number): number {
  const notional = input.marginUsdt * input.leverage;
  const fees = notional * (input.feeRate ?? DEFAULT_FEE_RATE) * 2;
  const move = (usdt + fees) / notional;
  return input.entry * (1 + move * sign(input.direction));
}

/**
 * Estimates one manual trade. Returns undefined until entry, margin and
 * leverage are all positive.
 */
function estimate(input: ManualTradeInput): ManualTradeEstimate | undefined {
  const { entry, leverage, marginUsdt } = input;
  if (!(entry > 0) || !(marginUsdt > 0) || !(leverage >= 1)) return undefined;

  const notionalUsdt = marginUsdt * leverage;
  const feesUsdt = notionalUsdt * (input.feeRate ?? DEFAULT_FEE_RATE) * 2;
  const tpUsdt = input.tp && input.tp > 0 ? resultAt(input, input.tp) : undefined;
  const slUsdt = input.sl && input.sl > 0 ? resultAt(input, input.sl) : undefined;
  const retracePct = input.tpRetracePct;
  const retracePrice =
    input.tpRetracePrice && input.tpRetracePrice > 0
      ? input.tpRetracePrice
      : retracePct && retracePct > 0 && retracePct < 100
        ? planExit.retraceLine(input.direction, entry, retracePct)
        : undefined;

  // The exit rules also stop a trade by net USDT loss and by percent price
  // move; whichever sits closer to the entry than the SL line fires first.
  const stops: NonNullable<ManualTradeEstimate["earlierStop"]>[] = [];
  const stopLossUsdt = Number(input.trading?.stopLossUSDT ?? DEFAULT_STOP_LOSS_USDT);
  if (stopLossUsdt > 0) {
    stops.push({ price: priceForResult(input, -stopLossUsdt), rule: "stopLossUSDT", usdt: -stopLossUsdt });
  }
  const stopLossPct = Number(input.trading?.stopLossPercent);
  if (stopLossPct > 0) {
    const price = entry * (1 - (stopLossPct / 100) * sign(input.direction));
    stops.push({ price, rule: "stopLossPercent", usdt: resultAt(input, price) });
  }
  const distance = (price: number) => Math.abs(price - entry);
  const closest = stops.sort((a, b) => distance(a.price) - distance(b.price))[0];
  const slDistance = input.sl && input.sl > 0 ? distance(input.sl) : Number.POSITIVE_INFINITY;

  return {
    earlierStop: closest && distance(closest.price) < slDistance ? closest : undefined,
    feesUsdt,
    liquidation: leverage > 1 ? entry * (1 - sign(input.direction) / leverage) : undefined,
    notionalUsdt,
    quantity: notionalUsdt / entry,
    retrace: retracePrice === undefined ? undefined : { price: retracePrice, usdt: resultAt(input, retracePrice) },
    rr: tpUsdt !== undefined && slUsdt !== undefined && slUsdt < 0 ? tpUsdt / -slUsdt : undefined,
    slUsdt,
    tpUsdt,
  };
}

const manualTrade = { defaultFeeRate: DEFAULT_FEE_RATE, estimate, resultAt } as const;

export default manualTrade;
