import runtimeMcpConfigBacktest from "../config-backtest";
import runtimeMcpIdentity from "../identity";
import mcpSchema from "../schema";
import type { RuntimeMcpTool } from "../types";

const configBacktestTools: RuntimeMcpTool[] = [
  {
    name: "config_backtest_read",
    description:
      "Read which saved backtest run stands behind this instance's trading config, and what that run scored. Returns configHash (a 5-character fingerprint of the trading settings running now), status, and backtest: the run's id, label, save time t (ms), its own config hash, backtestConfig (range and run options, without settings) and leaderboard (gainPct, cagrPct, winRate, positionsClosed, tradesPerDay, sharpeRatio, avgMonthlyProfitPct, monthlyGain, drawdown ranges and the other leaderboard metrics; percent fields are in percent, drawdown fractions are 0..1). status is linked when the settings still have the backtest's hash, changed when they have been edited since (the metrics then describe an older config), none when no backtest is linked (backtest is null). These are backtest results, not realized trading results: use finance_summary or treasury_read for those.",
    // Performance figures, like finance_summary: the same token reads both.
    permissions: ["trade_history.read"],
    readOnly: true,
    inputSchema: mcpSchema.object(),
    // PROD:MCP_CONFIG_BACKTEST
    handler: () =>
      runtimeMcpConfigBacktest.read({
        instanceName: runtimeMcpIdentity.getAppName(),
      }),
  },
];

export default configBacktestTools;
