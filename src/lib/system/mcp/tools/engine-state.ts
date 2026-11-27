import runtimeMcpEngineState from "../engine-state";
import mcpSchema from "../schema";
import type { RuntimeMcpTool } from "../types";

const engineStateTools: RuntimeMcpTool[] = [
  {
    name: "engine_state_read",
    description:
      "Read the Precision runtime engine state: lifecycle flags, config with account credentials and token secrets stripped, per-account balances, open positions with their entry/close volatility-point ids, mark prices with staleness, and per-symbol volatility points including which account consumed each point id (usedBy markers). When the engine is stopped, stateSource reports retained or hydrated instead of live. Use to debug entry blocks such as VOLATILITY_POINT_USED.",
    permissions: ["engine_state.read"],
    readOnly: true,
    inputSchema: mcpSchema.object({
      symbol: {
        type: "string",
        description:
          "Optional coin symbol, for example LINK or LINK_USDT. Returns the recent volatility-point array for that symbol.",
      },
      vPointsLimit: {
        type: "number",
        description:
          "Maximum volatility points returned for the requested symbol, taken from the end of the array. Defaults to 200, maximum 1000.",
      },
      includePnlHistory: {
        type: "boolean",
        description:
          "Include each position's pnl.history points (bounded). Defaults to false.",
      },
    }),
    // PROD:MCP_ENGINE_STATE
    handler: ({ args }) =>
      runtimeMcpEngineState.read({
        includePnlHistory: args.includePnlHistory === true,
        symbol: String(args.symbol ?? ""),
        vPointsLimit: Number(args.vPointsLimit) || undefined,
      }),
  },
];

export default engineStateTools;
