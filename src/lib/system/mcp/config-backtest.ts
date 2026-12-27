import configBacktest from "../runtime/config-backtest";
import type { RuntimeConfigBacktest } from "../runtime/types";
import { runtimeStorage } from "../storage";
import configHash from "../utils/config-hash";

/** `config_backtest_read` result. */
export interface RuntimeMcpConfigBacktest {
  generatedAt: string;
  instanceName: string;
  /** Config hash of the settings the instance runs now. */
  configHash: string | null;
  /**
   * linked: a backtest is linked and the settings still have its hash (or
   * the reference has no hash of today's recipe to compare). changed: the settings have changed since
   * the backtest, so its metrics describe an older config. none: no backtest
   * is linked.
   */
  status: "linked" | "changed" | "none";
  message: string;
  backtest: RuntimeConfigBacktest | null;
}

/**
 * Which status a reference has against the running config's hash.
 */
function statusOf(
  backtest: RuntimeConfigBacktest | undefined,
  runningHash: string | undefined,
): RuntimeMcpConfigBacktest["status"] {
  if (!backtest) return "none";
  return backtest.hash && runningHash && backtest.hash !== runningHash ? "changed" : "linked";
}

const MESSAGES: Record<RuntimeMcpConfigBacktest["status"], string> = {
  changed:
    "The settings have changed since this backtest. Its metrics describe the config as it was backtested, not as it runs now.",
  linked: "The instance runs the settings this backtest was run with.",
  none: "No backtest is linked to this instance's config.",
};

/** PROD:MCP_CONFIG_BACKTEST — the saved backtest run behind the running config. */
async function read(params: { instanceName: string }): Promise<RuntimeMcpConfigBacktest> {
  const { config } = await runtimeStorage.catalog.ensure();
  const backtest = configBacktest.current(config.management.backtest);
  const runningHash = configHash.of(config);
  const status = statusOf(backtest, runningHash);
  return {
    backtest: backtest ?? null,
    configHash: runningHash ?? null,
    generatedAt: new Date().toISOString(),
    instanceName: params.instanceName,
    message: MESSAGES[status],
    status,
  };
}

const runtimeMcpConfigBacktest = { read, statusOf } as const;

export default runtimeMcpConfigBacktest;
