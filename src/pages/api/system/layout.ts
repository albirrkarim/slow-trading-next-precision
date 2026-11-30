import type { NextApiRequest, NextApiResponse } from "next";

import { systemLog } from "@/lib/system/logging";
import { runtimeLayout, runtimeLogs } from "@/lib/system/storage";
import type { LayoutPatch } from "@/lib/system/utils/ui/layout-file";

/**
 * PROD:LAYOUT_STORAGE — the operator's chart workspace (`prod/layout.json`).
 * GET returns `{ layout: { v, grid?, ind?, draw, entry? } }`. PUT takes a
 * change to one or more sections, `{ grid?, ind?, entry?, draw?: { symbol,
 * plans, measures } }` (`draw` replaces one coin's drawings), and returns the
 * stored layout.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") {
      res.status(200).json({ layout: await runtimeLayout.load() });
      return;
    }
    if (req.method === "PUT") {
      const body = (req.body ?? {}) as Record<string, any>;
      const patch: LayoutPatch = {};
      if (body.grid !== undefined) patch.grid = body.grid;
      if (body.ind !== undefined) patch.ind = body.ind;
      if (body.entry !== undefined) patch.entry = body.entry;
      if (body.draw !== undefined) {
        const symbol = String(body.draw?.symbol ?? "").trim().toUpperCase().replace(/_?USDT$/, "");
        if (!/^[A-Z0-9]{1,20}$/.test(symbol)) {
          res.status(400).json({ error: "A coin symbol is required for drawings." });
          return;
        }
        patch.draw = { measures: body.draw.measures, plans: body.draw.plans, symbol };
      }
      if (Object.keys(patch).length === 0) {
        res.status(400).json({ error: "Nothing to save: send grid, ind, entry or draw." });
        return;
      }
      res.status(200).json({ layout: await runtimeLayout.update(patch) });
      return;
    }
    res.setHeader("Allow", ["GET", "PUT"]);
    res.status(405).end(`Method ${req.method} Not Allowed`);
  } catch (error: any) {
    await runtimeLogs
      .appendError({ source: "api.system.layout", error, details: { method: req.method } })
      .catch((logError) => {
        systemLog.error("[precision] failed to write layout error log", logError);
      });
    res.status(500).json({ error: error?.message ?? "Failed to handle the layout" });
  }
}
