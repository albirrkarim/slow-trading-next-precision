import runtimeMcpFinanceSummary from "../finance-summary";
import runtimeMcpHistory from "../history";
import runtimeMcpTradeHistoryPagination from "../history-pagination";
import runtimeMcpIdentity from "../identity";
import mcpSchema from "../schema";
import type { RuntimeMcpTool } from "../types";

const MAX_PAGE = 500;
const DEFAULT_PAGE = 50;

const historyTools: RuntimeMcpTool[] = [
  {
    name: "trade_history_read",
    description:
      "Read combined PRECISION trade history and open positions across the exchange accounts included in accounting. Each position retains its account slug and accounts excluded from accounting are left out.",
    permissions: ["trade_history.read"],
    readOnly: true,
    inputSchema: mcpSchema.object({
      mode: mcpSchema.mode("History"),
      symbol: {
        type: "string",
        description: "Optional symbol filter, for example BTC.",
      },
      limit: {
        type: "number",
        description: `Maximum closed history rows to return, up to ${MAX_PAGE}. Defaults to ${DEFAULT_PAGE}.`,
      },
      cursor: {
        type: "string",
        maxLength: 2048,
        description:
          "Opaque cursor from the previous page. It is bound to the resolved mode and symbol filter.",
      },
      includeOpenPositions: {
        type: "boolean",
        description: "Whether to include open positions. Defaults to true.",
      },
    }),
    // PROD:MULTI_ACCOUNT_COMBINED_MCP_DATA
    handler: async ({ args }) => {
      const symbol = String(args.symbol ?? "");
      const combined = await runtimeMcpHistory.read({
        defaultMode: "active",
        includeOpenPositions: args.includeOpenPositions !== false,
        requestedMode: args.mode,
        symbol,
      });
      const page = runtimeMcpTradeHistoryPagination.paginate({
        cursor: args.cursor,
        limit: Math.min(MAX_PAGE, Math.max(1, Number(args.limit) || DEFAULT_PAGE)),
        mode: combined.mode,
        positions: combined.closed,
        symbol,
      });

      return {
        accounts: combined.accounts,
        activeMode: combined.activeMode,
        mode: combined.mode,
        history: page.items,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        openPositions: combined.open,
        totalClosed: combined.closed.length,
      };
    },
  },
  {
    name: "finance_summary",
    description:
      "Summarize realized net USDT P&L across the exchange accounts included in accounting from closed PRECISION trades inside one bounded UTC date range. Accounts excluded from accounting, balance changes, and open-position unrealized P&L are excluded.",
    permissions: ["trade_history.read"],
    readOnly: true,
    inputSchema: mcpSchema.object(
      {
        start: mcpSchema.day("Start of the range."),
        end: mcpSchema.day("End of the range."),
        mode: mcpSchema.mode("Trading", undefined, "live"),
      },
      ["start", "end"],
    ),
    // PROD:MCP_FINANCE_SUMMARY
    // PROD:MULTI_ACCOUNT_COMBINED_MCP_DATA
    handler: async ({ args }) => {
      // Validated first, then only the trades closed inside it are read.
      const range = runtimeMcpFinanceSummary.range.resolve(args.start, args.end);
      const combined = await runtimeMcpHistory.read({
        closedRange: range,
        defaultMode: "live",
        includeOpenPositions: false,
        requestedMode: args.mode,
      });

      return {
        ...runtimeMcpFinanceSummary.create({
          end: range.end,
          instanceName: runtimeMcpIdentity.getAppName(),
          mode: combined.mode,
          positions: combined.closed,
          start: range.start,
        }),
        accounts: combined.accounts,
      };
    },
  },
];

export default historyTools;
