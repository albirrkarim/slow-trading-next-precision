import type { NextApiRequest, NextApiResponse } from "next";

import production from "@/lib/production";
import { systemLog } from "@/lib/system/logging";
import { runtimeLogs } from "@/lib/system/storage";
import planExit from "@/lib/system/trading/plan-exit";

/** A finite positive number from untrusted input, else undefined (the level is removed). */
function level(value: unknown): number | undefined {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * PROD:MANUAL_POSITION_PLAN_EDIT — replaces the take profit, stop loss,
 * TP retrace line and timeout of one open position's plan. A level left out
 * or null is removed. `coins` replaces the coin rules when it is a list and
 * leaves them alone when left out.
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
    const plan = (body.plan ?? {}) as Record<string, unknown>;
    const result = await production.manual.position.setPlan({
      accountSlug,
      direction: rawDirection === "LONG" || rawDirection === "SHORT" ? rawDirection : undefined,
      plan: {
        // Left out keeps the position's coin rules; a list (even empty) replaces them.
        coins: Array.isArray(plan.coins) ? (planExit.coins.normalize(plan.coins) ?? []) : undefined,
        exp: level(plan.exp),
        sl: level(plan.sl),
        tp: level(plan.tp),
        tpRetracePrice: level(plan.tpRetracePrice),
      },
      symbol,
    });
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(200).json({ plan: result.plan ?? null });
  } catch (error: any) {
    await runtimeLogs
      .appendError({
        source: "api.system.manual.plan",
        error,
        details: { account: req.body?.account, symbol: req.body?.symbol },
      })
      .catch((logError) => {
        systemLog.error("[precision] failed to write manual plan error log", logError);
      });
    res.status(500).json({ error: error?.message ?? "Failed to change the position plan" });
  }
}
