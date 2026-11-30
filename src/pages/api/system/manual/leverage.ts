import type { NextApiRequest, NextApiResponse } from "next";

import { runWithExchangeAccount } from "@/lib/exchange/account-context";
import { getFuturesLeverageBrackets } from "@/lib/exchange/platform/binance/futures/leverage";
import { systemLog } from "@/lib/system/logging";
import { runtimeStorage } from "@/lib/system/storage";
import runtimeAccountState from "@/lib/system/storage/account-state";
import leverageLimit, { type LeverageTier } from "@/lib/system/trading/leverage-limit";

/** Brackets rarely change; one read per coin every few hours is plenty. */
const CACHE_MS = 6 * 3_600_000;
const cache = new Map<string, { t: number; tiers: LeverageTier[] }>();

/**
 * PROD:MANUAL_LEVERAGE_LIMIT — a futures coin's leverage tiers on Binance
 * (`GET /fapi/v1/leverageBracket`, signed), read with the chosen account's
 * key, else any account that has one. Without tiers it returns `error`: why
 * no account could read them (no key, or each account's Binance failure in
 * words), which the form shows in place of the limit.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    res.status(405).end(`Method ${req.method} Not Allowed`);
    return;
  }
  const coin = String(req.query.symbol ?? "").trim().toUpperCase().replace(/_?USDT$/, "");
  if (!/^[A-Z0-9]{1,20}$/.test(coin)) {
    res.status(400).json({ error: "A coin symbol is required." });
    return;
  }
  const symbol = `${coin}USDT`;
  const accountSlug = String(req.query.account ?? "");
  const cached = cache.get(symbol);
  if (cached && Date.now() - cached.t < CACHE_MS) {
    res.status(200).json({ symbol: coin, tiers: cached.tiers });
    return;
  }

  const catalog = await runtimeStorage.catalog.load();
  const withKey = catalog.config.accounts.filter(
    (account) => (account.type ?? "binance") === "binance" && account.credentials?.apiKey && account.credentials?.apiSecret,
  );
  // The chosen account first: limits can differ a little between accounts.
  const ordered = [...withKey.filter((account) => account.slug === accountSlug), ...withKey.filter((account) => account.slug !== accountSlug)];
  if (ordered.length === 0) {
    res.status(200).json({
      error: "No Binance account has an API key saved, so the leverage limit cannot be read.",
      symbol: coin,
      tiers: [],
    });
    return;
  }
  const failures: string[] = [];
  for (const account of ordered) {
    try {
      const brackets = await runWithExchangeAccount(runtimeAccountState.toExchangeAccount(account), () =>
        getFuturesLeverageBrackets(symbol),
      );
      const tiers = brackets.map((tier) => ({ from: tier.notionalFloor, max: tier.initialLeverage, to: tier.notionalCap }));
      if (tiers.length === 0) {
        failures.push(`${account.name ?? account.slug}: Binance returned no leverage brackets for ${symbol}.`);
        continue;
      }
      cache.set(symbol, { t: Date.now(), tiers });
      res.status(200).json({ symbol: coin, tiers });
      return;
    } catch (error) {
      systemLog.warn(`[manual leverage] ${symbol} brackets failed for account ${account.slug}`, error);
      failures.push(`${account.name ?? account.slug}: ${leverageLimit.failureReason(error as { code?: number; message?: string })}`);
    }
  }
  // Accounts usually fail for the same reason; say it once.
  const unique = [...new Set(failures.map((line) => line.slice(line.indexOf(": ") + 2)))];
  res.status(200).json({
    error: `Binance leverage limit unavailable. ${unique.length === 1 ? `${ordered.map((account) => account.name ?? account.slug).join(", ")}: ${unique[0]}` : failures.join(" ")}`,
    symbol: coin,
    tiers: [],
  });
}
