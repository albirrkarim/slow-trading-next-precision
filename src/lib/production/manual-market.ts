import { getExchange } from "@/lib/exchange";
import binanceKlineStream from "@/lib/exchange/platform/binance/kline-stream";
import { resolveMarketTypeForTradingMode } from "@/lib/exchange/utils";
import { runtimeStorage } from "@/lib/system/storage";

import adapter from "./adapter";

const MINUTE_MS = 60_000;

/**
 * Market access for the manual-trading loops (alerts, pending entries): the
 * trading engine's kline stream and REST backfill, without its state. One
 * process-wide stream is shared, so nothing here opens a second connection.
 */
async function open(now: number) {
  const { management } = (await runtimeStorage.catalog.load()).config;
  const marketType = resolveMarketTypeForTradingMode(management.tradingMode);
  const exchange = getExchange(management.exchangeType, {
    defaultTradingMode: management.tradingMode,
  });
  const market = adapter.market.create({
    clock: { now: () => now },
    exchange,
    liveFeed:
      exchange.exchangeType === "binance"
        ? binanceKlineStream.shared({ marketType })
        : undefined,
  });
  return { exchangeType: management.exchangeType, market, marketType, now };
}

export type ManualMarket = Awaited<ReturnType<typeof open>>;

/** Latest price of one coin: the stream's forming candle, else the last REST close. */
async function price(
  source: ManualMarket,
  symbol: string,
  base: "1m" | "5m",
): Promise<number | undefined> {
  const live = source.market.live?.markPrice(symbol, base)?.price;
  if (live !== undefined) return live;
  const klines = await source.market.getKlines({
    endTime: source.now,
    exactDate: true,
    interval: base,
    marketType: source.marketType,
    startTime: source.now - 3 * (base === "1m" ? MINUTE_MS : 5 * MINUTE_MS),
    symbol: `${symbol}_USDT`,
  });
  const close = Number(klines.at(-1)?.[4]);
  return Number.isFinite(close) && close > 0 ? close : undefined;
}

const manualMarket = { open, price } as const;

export default manualMarket;
