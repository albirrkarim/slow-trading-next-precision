import type { NextApiRequest, NextApiResponse } from "next";
import { runtimeStorage } from "@/lib/system/storage";
import blackSwan from "@/lib/system/trading/black-swan";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    res.status(405).end(`Method ${req.method} Not Allowed`);
    return;
  }

  try {
    const action = req.body?.action;
    if (action !== "acknowledge-recovery" && action !== "reset-normal") {
      res.status(400).json({ error: "Unknown Black Swan action" });
      return;
    }

    const catalog = await runtimeStorage.catalog.load();
    const current = blackSwan.state.normalize(
      (await runtimeStorage.status.load(catalog.mode)).blackSwan,
    );

    // PROD:BLACK_SWAN_MANUAL_RESET — back to NORMAL now, recorded on the timeline.
    if (action === "reset-normal") {
      if (current.status === "NORMAL") {
        throw new Error("Black Swan protection is already NORMAL.");
      }
      const t = Date.now();
      const next = blackSwan.state.resetToNormal(current, t);
      const state = (
        await runtimeStorage.status.update(catalog.mode, (status) => {
          status.blackSwan = next;
          const timeline = status.blackSwanTimeline;
          if (timeline && t >= timeline.endTime) {
            const last = timeline.segments.at(-1);
            timeline.segments.push({
              t,
              status: "NORMAL",
              reason: "MANUAL_RESET",
              enabled: last?.enabled ?? timeline.enabled,
            });
            timeline.endTime = t;
          }
        })
      ).blackSwan;
      res.status(200).json({ state });
      return;
    }

    if (current.status !== "RECOVERY") {
      throw new Error("Black Swan protection is not in RECOVERY.");
    }

    const state = (
      await runtimeStorage.status.update(catalog.mode, (status) => {
        status.blackSwan = blackSwan.state.acknowledge(current);
      })
    ).blackSwan;
    res.status(200).json({ state });
  } catch (error) {
    res.status(409).json({
      error: error instanceof Error ? error.message : "Action failed",
    });
  }
}
