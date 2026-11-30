import type { NextApiRequest, NextApiResponse } from "next";

import { systemLog } from "@/lib/system/logging";
import runtimeAccounts from "@/lib/system/runtime/accounts";
import { runtimeLogs, runtimePendingEntries, runtimeStorage } from "@/lib/system/storage";
import tradingEntry from "@/lib/system/trading/entry";
import manualPosition from "@/lib/system/trading/manual-position";
import pendingEntry, { type PendingEntryInput } from "@/lib/system/trading/pending-entry";
import planExit from "@/lib/system/trading/plan-exit";

/** A finite number from untrusted input, else undefined. */
function finite(value: unknown): number | undefined {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * PROD:PENDING_ENTRY — manual positions armed on /live. GET lists the
 * waiting and recently ended ones; POST arms one in the engine's current
 * mode; DELETE `?id=` cancels a waiting one.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  try {
    const catalog = await runtimeStorage.catalog.load();

    if (req.method === "POST") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const account = catalog.config.accounts.find(
        (item) => item.slug === String(body.account ?? "").trim(),
      );
      if (!account) {
        res.status(400).json({ error: "Choose the account to trade with." });
        return;
      }
      const plan = (body.plan ?? {}) as Record<string, unknown>;
      const direction = String(body.direction ?? "").trim().toUpperCase();
      const input: PendingEntryInput = {
        account: account.slug,
        adversePct: finite(body.adversePct) ?? -1,
        dir: direction === "SHORT" ? "SHORT" : "LONG",
        entry: finite(body.entry) ?? 0,
        exp: finite(plan.exp),
        favorPct: finite(body.favorPct) ?? -1,
        from: finite(body.from) ?? 0,
        leverage: finite(body.leverage) ?? 0,
        marginUsdt: finite(body.marginUsdt) ?? 0,
        notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 500) || undefined : undefined,
        sl: finite(plan.sl),
        symbol: String(body.symbol ?? "").trim().toUpperCase().replace(/_?USDT$/, ""),
        to: finite(body.to) ?? 0,
        tp: finite(plan.tp),
        tpRetracePct: finite(plan.tpRetracePct),
        coins: planExit.coins.normalize(plan.coins),
        // Without a config the position runs on its plan alone.
        trading: body.trading
          ? runtimeAccounts.trading.migrate(body.trading)
          : manualPosition.config.defaults(account.trading),
        vp: body.exitOnNextVPoint === true,
      };
      const now = Date.now();
      const invalid =
        direction !== "LONG" && direction !== "SHORT"
          ? "Direction must be LONG or SHORT."
          : pendingEntry.invalidReason(input, now, tradingEntry.getSymbols(catalog.config));
      if (invalid) {
        res.status(400).json({ error: invalid });
        return;
      }
      const armed = pendingEntry.create(input, catalog.mode, now);
      await runtimePendingEntries.update((entries) => [...entries, armed]);
    } else if (req.method === "DELETE") {
      const id = String(req.query.id ?? "");
      const now = Date.now();
      await runtimePendingEntries.update((entries) =>
        entries.map((entry) =>
          entry.id === id && entry.status === "waiting"
            ? { ...entry, doneAt: now, msg: "Cancelled by you.", status: "cancelled" as const }
            : entry,
        ),
      );
    } else if (req.method !== "GET") {
      res.setHeader("Allow", ["GET", "POST", "DELETE"]);
      res.status(405).end(`Method ${req.method} Not Allowed`);
      return;
    }

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      entries: await runtimePendingEntries.load(),
      mode: catalog.mode,
    });
  } catch (error: any) {
    await runtimeLogs
      .appendError({ source: "api.system.manual.pending", error, details: { method: req.method } })
      .catch((logError) => {
        systemLog.error("[precision] failed to write pending entry error log", logError);
      });
    res.status(500).json({ error: error?.message ?? "Failed to handle pending entries" });
  }
}
