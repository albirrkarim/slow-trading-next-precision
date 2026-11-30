import type { NextApiRequest, NextApiResponse } from "next";

import { systemLog } from "@/lib/system/logging";
import { runtimeChartIndicators, runtimeLogs } from "@/lib/system/storage";
import chartIndicators from "@/lib/system/utils/ui/chart-indicators";

/**
 * PROD:CHART_INDICATORS_STORAGE — the chart indicator list shared by every
 * chart. GET returns it in compact form (`config: null` when none was saved);
 * PUT `{ config }` replaces it.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") {
      const stored = await runtimeChartIndicators.load();
      res.status(200).json({ config: stored && chartIndicators.stored.encode(stored) });
      return;
    }
    if (req.method === "PUT") {
      const raw = (req.body ?? {}).config;
      if (!chartIndicators.stored.isStored(raw)) {
        res.status(400).json({ error: "An indicator list is required." });
        return;
      }
      const saved = await runtimeChartIndicators.save(raw);
      res.status(200).json({ config: chartIndicators.stored.encode(saved) });
      return;
    }
    res.setHeader("Allow", ["GET", "PUT"]);
    res.status(405).end(`Method ${req.method} Not Allowed`);
  } catch (error: any) {
    await runtimeLogs
      .appendError({ source: "api.system.chart-indicators", error, details: { method: req.method } })
      .catch((logError) => {
        systemLog.error("[precision] failed to write chart indicators error log", logError);
      });
    res.status(500).json({ error: error?.message ?? "Failed to handle chart indicators" });
  }
}
