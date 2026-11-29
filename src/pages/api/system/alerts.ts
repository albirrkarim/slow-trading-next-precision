import type { NextApiRequest, NextApiResponse } from "next";

import production from "@/lib/production";
import { systemLog } from "@/lib/system/logging";
import { systemNotifDelivery } from "@/lib/system/notification";
import { runtimeAlerts, runtimeLogs } from "@/lib/system/storage";

/**
 * PROD:MANUAL_ALERT_RULES — the operator's alert indicators and rules.
 * GET reads them with each rule's latest check and the channels an alert
 * would be delivered to; PUT saves them and checks once right away; POST
 * only checks now.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  try {
    if (req.method === "PUT") {
      await runtimeAlerts.config.save(req.body);
      await production.alerts.run.once();
    } else if (req.method === "POST") {
      await production.alerts.run.once();
    } else if (req.method !== "GET") {
      res.setHeader("Allow", ["GET", "PUT", "POST"]);
      res.status(405).end(`Method ${req.method} Not Allowed`);
      return;
    }

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      channels: await systemNotifDelivery.channels("NOTIF_MANUAL_ALERT"),
      config: await runtimeAlerts.config.load(),
      status: production.alerts.status(),
    });
  } catch (error: any) {
    await runtimeLogs
      .appendError({ source: "api.system.alerts", error, details: { method: req.method } })
      .catch((logError) => {
        systemLog.error("[precision] failed to write alerts error log", logError);
      });
    res.status(500).json({ error: error?.message ?? "Failed to handle alerts" });
  }
}
