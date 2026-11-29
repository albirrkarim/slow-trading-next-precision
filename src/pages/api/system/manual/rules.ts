import type { NextApiRequest, NextApiResponse } from "next";

import production from "@/lib/production";
import { systemLog } from "@/lib/system/logging";
import runtimeAccounts from "@/lib/system/runtime/accounts";
import { runtimeLogs } from "@/lib/system/storage";

/**
 * PROD:MANUAL_POSITION_RULES_EDIT — replaces the rules of one open position:
 * its own Trading config (averaging and exit rules) and, with
 * `exitOnNextVPoint` given, the "close on the next volatility point" exit.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  try {
    if (req.method !== "POST") {
      res.setHeader("Allow", ["POST"]);
      res.status(405).end(`Method ${req.method} Not Allowed`);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const accountSlug = String(body.account ?? "").trim();
    const symbol = String(body.symbol ?? "").trim().toUpperCase();
    const rawDirection = String(body.direction ?? "").trim().toUpperCase();
    if (!accountSlug || !symbol) {
      res.status(400).json({ error: "Account and symbol are required." });
      return;
    }
    if (!body.trading || typeof body.trading !== "object") {
      res.status(400).json({ error: "Trading config is required." });
      return;
    }
    const result = await production.manual.position.setRules({
      accountSlug,
      direction: rawDirection === "LONG" || rawDirection === "SHORT" ? rawDirection : undefined,
      exitOnNextVPoint: typeof body.exitOnNextVPoint === "boolean" ? body.exitOnNextVPoint : undefined,
      symbol,
      trading: runtimeAccounts.trading.migrate(body.trading),
    });
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(200).json(result);
  } catch (error: any) {
    await runtimeLogs
      .appendError({
        source: "api.system.manual.rules",
        error,
        details: { account: req.body?.account, symbol: req.body?.symbol },
      })
      .catch((logError) => {
        systemLog.error("[precision] failed to write manual rules error log", logError);
      });
    res.status(500).json({ error: error?.message ?? "Failed to change the position rules" });
  }
}
