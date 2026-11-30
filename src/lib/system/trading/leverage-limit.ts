/** One notional tier of a coin's leverage limits on the exchange. */
export interface LeverageTier {
  /** Highest leverage in this tier. */
  max: number;
  /** Position notional (USDT) the tier starts at, inclusive. */
  from: number;
  /** Position notional (USDT) the tier ends at, exclusive. */
  to: number;
}

/**
 * Highest leverage the exchange allows for `marginUsdt` of margin: the
 * largest `L` whose position (`marginUsdt × L`) still sits in a tier that
 * allows `L`. Undefined without tiers or a positive margin.
 */
function maxFor(tiers: LeverageTier[], marginUsdt: number): number | undefined {
  if (tiers.length === 0 || !(marginUsdt > 0)) return undefined;
  let best = 0;
  for (const tier of tiers) {
    // In this tier, the leverage is capped by the tier's own max and by the
    // notional staying under the tier's cap.
    const byCap = Math.floor((tier.to - 1e-9) / marginUsdt);
    const candidate = Math.min(tier.max, byCap);
    if (candidate >= 1 && marginUsdt * candidate >= tier.from) best = Math.max(best, candidate);
  }
  return best >= 1 ? best : undefined;
}

/** The tier a position of `notionalUsdt` falls in. */
function tierOf(tiers: LeverageTier[], notionalUsdt: number): LeverageTier | undefined {
  return tiers.find((tier) => notionalUsdt >= tier.from && notionalUsdt < tier.to) ?? tiers.at(-1);
}

/**
 * Why Binance would not give an account's leverage limits, in words the
 * operator can act on, from the error's code and message.
 */
function failureReason(error: { code?: number | string; message?: string } | undefined): string {
  const code = Number(error?.code);
  const message = String(error?.message ?? "");
  const ip = message.match(/request ip:\s*([0-9a-f.:]+)/i)?.[1];
  switch (code) {
    case -2015:
      return ip
        ? `Binance refused the API key from this server's IP ${ip}: add the IP to the key's allowed list, or check the key's permissions (Binance −2015).`
        : "Binance refused the API key: its IP restriction or permissions do not allow this request (Binance −2015).";
    case -2014:
      return "The API key's format is invalid: check the key saved for the account (Binance −2014).";
    case -1022:
      return "The request signature is invalid: check the API secret saved for the account (Binance −1022).";
    case -1021:
      return "This server's clock is out of sync with Binance (Binance −1021).";
    default:
      if (/rate limit|429|418/i.test(message)) return "Binance is rate-limiting this server; try again in a minute.";
      if (/fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT|network/i.test(message)) return "Binance could not be reached from this server.";
      return `Binance answered with an error${Number.isFinite(code) ? ` (${code})` : ""}: ${message || "unknown"}.`;
  }
}

const leverageLimit = { failureReason, maxFor, tierOf } as const;

export default leverageLimit;
