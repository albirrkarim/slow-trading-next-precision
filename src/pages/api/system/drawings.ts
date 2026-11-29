import type { NextApiRequest, NextApiResponse } from "next";

import { systemLog } from "@/lib/system/logging";
import { runtimeLiveDrawings, runtimeLogs } from "@/lib/system/storage";
import liveDrawings from "@/lib/system/utils/ui/live-drawings";

/**
 * PROD:LIVE_DRAWINGS — the operator's /live drawings (trade plans and
 * measurements). GET reads every coin's; PUT `{ symbol, plans, measures }`
 * replaces one coin's.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") {
      res.status(200).json({ drawings: await runtimeLiveDrawings.load() });
      return;
    }
    if (req.method === "PUT") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const symbol = liveDrawings.coinOf(String(body.symbol ?? ""));
      if (!/^[A-Z0-9]{1,20}$/.test(symbol)) {
        res.status(400).json({ error: "A coin symbol is required." });
        return;
      }
      const saved = await runtimeLiveDrawings.saveCoin(symbol, { measures: body.measures as never, plans: body.plans as never });
      res.status(200).json({ drawings: saved, symbol });
      return;
    }
    res.setHeader("Allow", ["GET", "PUT"]);
    res.status(405).end(`Method ${req.method} Not Allowed`);
  } catch (error: any) {
    await runtimeLogs
      .appendError({ source: "api.system.drawings", error, details: { method: req.method } })
      .catch((logError) => {
        systemLog.error("[precision] failed to write drawings error log", logError);
      });
    res.status(500).json({ error: error?.message ?? "Failed to handle drawings" });
  }
}
