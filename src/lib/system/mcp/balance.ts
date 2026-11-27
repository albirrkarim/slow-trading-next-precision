import runtimeDashboard from "../dashboard";
import { runtimeBalanceSnapshots } from "../storage";
import runtimeMcpAccountScope from "./account-scope";
import runtimeMcpBalanceGain from "./balance-gain";
import runtimeMcpBalanceSummary, {
  type RuntimeMcpBalanceSummary,
} from "./balance-summary";

// PROD:MCP_BALANCE
// PROD:MULTI_ACCOUNT_COMBINED_MCP_BALANCE

interface RuntimeMcpBalanceReadParams {
  instanceName: string;
  requestedMode: unknown;
  /** Optional inclusive UTC range (YYYY-MM-DD) to report the balance gain over. */
  gainStart?: unknown;
  gainEnd?: unknown;
}

/** Reads and combines the requested balance mode across every enabled account. */
async function read(
  params: RuntimeMcpBalanceReadParams,
): Promise<RuntimeMcpBalanceSummary> {
  const scope = await runtimeMcpAccountScope.resolve({
    defaultMode: "active",
    requestedMode: params.requestedMode,
  });

  const dashboardState = await runtimeDashboard.state.buildCombined({
    accountSlugs: scope.accounts.map((account) => account.slug),
    mode: scope.mode,
  });

  const summary = runtimeMcpBalanceSummary.create({
    activeMode: scope.activeMode,
    dashboardState,
    instanceName: params.instanceName,
    mode: scope.mode,
  });
  if (params.gainStart === undefined && params.gainEnd === undefined) {
    return summary;
  }

  // PROD:MCP_BALANCE_GAIN — per-account daily snapshots of the read's mode.
  const range = runtimeMcpBalanceGain.resolveRange(
    params.gainStart,
    params.gainEnd,
  );
  const today = new Date().toISOString().slice(0, 10);
  const accounts = await Promise.all(
    summary.accounts.map(async (account) => ({
      ...account,
      gain: runtimeMcpBalanceGain.compute({
        ...range,
        currentTotal: account.balance.totalAsset,
        snapshots: await runtimeBalanceSnapshots.read({
          account: account.slug,
          mode: scope.mode,
        }),
        today,
      }),
    })),
  );

  return {
    ...summary,
    accounts,
    gain: runtimeMcpBalanceGain.combine(accounts.map((account) => account.gain)),
  };
}

const runtimeMcpBalance = { read } as const;

export default runtimeMcpBalance;
