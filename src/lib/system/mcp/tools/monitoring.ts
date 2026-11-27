import runtimeMcpIdentity from "../identity";
import runtimeMcpMonitoring from "../monitoring";
import mcpSchema from "../schema";
import type { RuntimeMcpTool } from "../types";

type MonitoringSection = "config" | "automation" | "logs";

const monitoringTools: RuntimeMcpTool[] = [
  {
    name: "monitoring_snapshot_read",
    description:
      "Read a versioned, credential-free snapshot of PRECISION profile configuration, every account's profile (slug, name, type, description, entriesEnabled, accountingEnabled, strategyNotes) and effective strategy, withdrawal and Safe Haven schedules, and optional bounded operational logs.",
    permissions: ["monitoring.read"],
    readOnly: true,
    inputSchema: mcpSchema.object({
      mode: mcpSchema.mode("Context"),
      include: {
        type: "array",
        items: { type: "string", enum: ["config", "automation", "logs"] },
        description: "Sections to include. Defaults to config and automation.",
      },
      logLimit: {
        type: "number",
        description:
          "Maximum recent entries per log kind, from 1 to 100. Defaults to 20.",
      },
    }),
    handler: ({ args }) =>
      runtimeMcpMonitoring.read(
        {
          include: args.include as MonitoringSection[] | undefined,
          logLimit: Number(args.logLimit) || undefined,
          mode: args.mode as "active" | "live" | "sandbox" | undefined,
        },
        runtimeMcpIdentity.getAppName(),
      ),
  },
];

export default monitoringTools;
