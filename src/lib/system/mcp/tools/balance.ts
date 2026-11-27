import runtimeMcpBalance from "../balance";
import runtimeMcpIdentity from "../identity";
import mcpSchema from "../schema";
import type { RuntimeMcpTool } from "../types";

const balanceTools: RuntimeMcpTool[] = [
  {
    name: "balance_read",
    description:
      "Read the canonical PRECISION USDT balance across the exchange accounts included in accounting, with an account breakdown. Returns available exchange-free balance, spendable capital, virtual reserve, Safe Haven, locked active-position margin, total asset, formulas, and a plain-language meaning for every field. totalAsset is available plus locked and is not floating equity or unrealized P&L. mode is the balance source of this read; activeMode is the mode the engine is actually trading in. For account notes, gains and open positions use treasury_read.",
    permissions: ["balance.read"],
    readOnly: true,
    inputSchema: mcpSchema.object({
      mode: mcpSchema.mode(
        "Balance",
        "live attempts an exchange refresh; sandbox uses simulated state.",
      ),
    }),
    // PROD:MCP_BALANCE
    // PROD:MULTI_ACCOUNT_COMBINED_MCP_BALANCE
    handler: ({ args }) =>
      runtimeMcpBalance.read({
        instanceName: runtimeMcpIdentity.getAppName(),
        requestedMode: args.mode,
      }),
  },
];

export default balanceTools;
