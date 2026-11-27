import type { NextApiRequest, NextApiResponse } from "next";

import { systemLog } from "@/lib/system/logging";
import { runtimeBalanceSnapshots, runtimeLogs, runtimeStorage } from "@/lib/system/storage";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ error: "Method not allowed" });
    }

    const requestedModeRaw = req.query.mode;
    const requestedMode = Array.isArray(requestedModeRaw)
      ? requestedModeRaw[0]
      : requestedModeRaw;
    const catalog = await runtimeStorage.catalog.ensure();
    const resolvedMode =
      requestedMode === "sandbox" || requestedMode === "live"
        ? requestedMode
        : catalog.mode;
    // PROD:MULTI_ACCOUNT_DAILY_BALANCE_SNAPSHOTS — the Accounting switch
    // decides, not New entries: a paused account keeps its balance history.
    const countedAccounts = catalog.config.accounts
      .filter((account) => account.accountingEnabled)
      .map((account) => account.slug);
    const snapshots = await runtimeBalanceSnapshots.readCombined({
      accounts: countedAccounts,
      mode: resolvedMode,
    });

    return res.status(200).json(snapshots);
  } catch (error: any) {
    systemLog.error("[precision] Failed to read balance snapshots", error);
    await runtimeLogs
      .appendError({
        source: "api.system.balance-snapshots",
        error,
        details: {
          method: req.method,
          mode: req.query.mode,
        },
      })
      .catch((logError) => {
        systemLog.error(
          "[precision] failed to write balance snapshots error log",
          logError,
        );
      });
    return res.status(500).json({ error: error.message ?? "Unknown error" });
  }
}
