import runtimeMcpIdentity from "../identity";
import mcpSchema from "../schema";
import runtimeMcpTreasury from "../treasury";
import type { RuntimeMcpTool } from "../types";

const treasuryTools: RuntimeMcpTool[] = [
  {
    name: "treasury_read",
    description:
      "Read everything a treasury view needs about this instance in one call: its description, the canonical balance, and per account its profile (entriesEnabled: false stops new positions only, open positions are still managed; accountingEnabled; strategyNotes), balance and live freshness. openPositions (overall and per account) gives the count, committed margin, summed fee-aware unrealized net P&L, the time of the newest monitoring pass behind those figures, and the positions themselves (biggest loss first, at most 50); that P&L is not part of totalAsset. Pass start and end to also get gain, overall and per account: the usdt and pct change of total asset from the baseline (the last daily snapshot before the range, else the first inside it; startDay says which) to the closing balance (the current balance when the range reaches today, else the last snapshot in it). Daily snapshots exist only for the mode the engine trades in, and deposits or withdrawals are not separated from trading results. mode is the balance source of this read; activeMode is the mode the engine is trading in.",
    // Balances plus open-position data, so it needs both.
    permissions: ["balance.read", "trade_history.read"],
    readOnly: true,
    inputSchema: mcpSchema.object({
      mode: mcpSchema.mode(
        "Balance and position",
        "live attempts an exchange refresh; sandbox uses simulated state.",
      ),
      start: mcpSchema.day("Start of the gain range; requires end."),
      end: mcpSchema.day("End of the gain range; requires start."),
    }),
    // PROD:MCP_TREASURY
    handler: ({ args }) =>
      runtimeMcpTreasury.read({
        end: args.end,
        instanceName: runtimeMcpIdentity.getAppName(),
        requestedMode: args.mode,
        start: args.start,
      }),
  },
];

export default treasuryTools;
