import { BinanceApiError, requestPrivate } from "../utils";

/**
 * Set Leverage for Futures Symbol
 * POST /fapi/v1/leverage
 *
 * @throws {BinanceApiError} When Binance rejects the account configuration.
 */
export async function setFuturesLeverage(
  symbol: string,
  leverage: number,
): Promise<boolean> {
  const FUTURES_BASE_URL = "https://fapi.binance.com";
  await requestPrivate<any>(
    "/fapi/v1/leverage",
    { symbol, leverage },
    "post",
    FUTURES_BASE_URL,
  );
  return true;
}

/**
 * Change Margin Type (ISOLATED or CROSSED)
 * POST /fapi/v1/marginType
 *
 * @throws {BinanceApiError} When Binance rejects the account configuration.
 */
export async function setFuturesMarginType(
  symbol: string,
  marginType: "ISOLATED" | "CROSSED",
): Promise<boolean> {
  try {
    const FUTURES_BASE_URL = "https://fapi.binance.com";
    await requestPrivate<any>(
      "/fapi/v1/marginType",
      { symbol, marginType },
      "post",
      FUTURES_BASE_URL,
    );
    return true;
  } catch (error: unknown) {
    // If "No need to change margin type" (code -4046), it's success
    if (error instanceof BinanceApiError && Number(error.code) === -4046) {
      return true;
    }

    throw error;
  }
}

/** One notional tier of a symbol's leverage bracket. */
export interface FuturesLeverageTier {
  /** Highest leverage allowed in this tier. */
  initialLeverage: number;
  /** Position notional (USDT) the tier starts at, inclusive. */
  notionalFloor: number;
  /** Position notional (USDT) the tier ends at, exclusive. */
  notionalCap: number;
}

/**
 * The symbol's leverage brackets for the current account, lowest notional
 * first. GET /fapi/v1/leverageBracket (signed).
 *
 * @throws {BinanceApiError} When Binance rejects the request.
 */
export async function getFuturesLeverageBrackets(symbol: string): Promise<FuturesLeverageTier[]> {
  const FUTURES_BASE_URL = "https://fapi.binance.com";
  const response = await requestPrivate<any>("/fapi/v1/leverageBracket", { symbol }, "get", FUTURES_BASE_URL);
  // One symbol comes back as an object, or as a one-item list on some accounts.
  const entry = Array.isArray(response) ? response.find((item) => item?.symbol === symbol) ?? response[0] : response;
  const brackets: any[] = Array.isArray(entry?.brackets) ? entry.brackets : [];
  return brackets
    .map((tier) => ({
      initialLeverage: Number(tier.initialLeverage),
      notionalCap: Number(tier.notionalCap),
      notionalFloor: Number(tier.notionalFloor),
    }))
    .filter((tier) => tier.initialLeverage > 0 && Number.isFinite(tier.notionalCap))
    .sort((a, b) => a.notionalFloor - b.notionalFloor);
}
