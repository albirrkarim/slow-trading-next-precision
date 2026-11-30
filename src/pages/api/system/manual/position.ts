import type { NextApiRequest, NextApiResponse } from "next";

import production from "@/lib/production";
import { systemLog } from "@/lib/system/logging";
import runtimeAccounts from "@/lib/system/runtime/accounts";
import { runtimeLogs, runtimeStorage } from "@/lib/system/storage";
import manualPosition, {
  type ManualPositionRequest,
} from "@/lib/system/trading/manual-position";
import planExit from "@/lib/system/trading/plan-exit";
import type { PositionPlan } from "@/lib/system/trading/types";

/** A finite number from untrusted input, else undefined. */
function finite(value: unknown): number | undefined {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : undefined;
}

/** TP price, SL price, timeout, retrace-line percent and coin rules from the request; unusable levels are dropped. */
function readPlan(raw: unknown): PositionPlan | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const input = raw as Record<string, unknown>;
  return {
    coins: planExit.coins.normalize(input.coins),
    exp: finite(input.exp),
    sl: finite(input.sl),
    tp: finite(input.tp),
    tpRetracePct: finite(input.tpRetracePct),
  };
}

/**
 * PROD:MANUAL_POSITION_FROM_LIVE — opens one operator position from /live, or
 * with `dryRun` reports what the request would do. The position follows the
 * engine's mode: simulated in sandbox, a real exchange order in live.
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
    const catalog = await runtimeStorage.catalog.load();
    const accountSlug = String(body.account ?? "").trim();
    const account = catalog.config.accounts.find(
      (item) => item.slug === accountSlug,
    );
    if (!account) {
      res.status(400).json({ error: "Choose the account to trade with." });
      return;
    }

    const direction = String(body.direction ?? "").trim().toUpperCase();
    const request: ManualPositionRequest = {
      accountSlug: account.slug,
      direction: direction === "SHORT" ? "SHORT" : "LONG",
      exitOnNextVPoint: body.exitOnNextVPoint === true,
      leverage: finite(body.leverage) ?? 0,
      marginUsdt: finite(body.marginUsdt) ?? 0,
      notes: typeof body.notes === "string" ? body.notes.slice(0, 500) : undefined,
      plan: readPlan(body.plan),
      symbol: String(body.symbol ?? ""),
      // Without a config the position runs on its plan alone.
      trading: body.trading
        ? runtimeAccounts.trading.migrate(body.trading)
        : manualPosition.config.defaults(account.trading),
    };
    if (direction !== "LONG" && direction !== "SHORT") {
      res.status(400).json({ error: "Direction must be LONG or SHORT." });
      return;
    }

    const dryRun = body.dryRun === true;
    const outcome = await production.manual.position.open(request, { dryRun });
    res.status(200).json({ dryRun, mode: catalog.mode, outcome });
  } catch (error: any) {
    await runtimeLogs
      .appendError({
        source: "api.system.manual.position",
        error,
        details: { account: req.body?.account, symbol: req.body?.symbol },
      })
      .catch((logError) => {
        systemLog.error(
          "[precision] failed to write manual position error log",
          logError,
        );
      });

    res.status(500).json({
      error: error?.message ?? "Failed to open the manual position",
    });
  }
}
