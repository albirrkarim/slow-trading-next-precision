import runtimeDashboard from "../dashboard";
import type { RuntimeDashboardState } from "../dashboard/types";
import type { RuntimeAccountConfig } from "../runtime/types";
import { runtimeBalanceSnapshots, runtimeStorage } from "../storage";
import type { RuntimeMode } from "../storage/runtime";
import runtimeMcpAccountProfile, {
  type RuntimeMcpAccountProfile,
} from "./account-profile";
import runtimeMcpAccountScope from "./account-scope";
import runtimeMcpBalanceGain, {
  type RuntimeMcpBalanceGain,
} from "./balance-gain";
import runtimeMcpBalanceSummary, {
  type RuntimeMcpBalance,
  type RuntimeMcpBalanceSource,
  type RuntimeMcpLiveBalanceFreshness,
} from "./balance-summary";
import runtimeMcpOpenPositions, {
  type RuntimeMcpOpenPositionsSummary,
} from "./open-positions";

// PROD:MCP_TREASURY

export interface RuntimeMcpTreasuryAccount extends RuntimeMcpAccountProfile {
  balance: RuntimeMcpBalance;
  /** Present in live mode only. */
  liveBalance?: RuntimeMcpLiveBalanceFreshness;
  openPositions: RuntimeMcpOpenPositionsSummary;
  /** Present when a range was requested; null when the account has no baseline. */
  gain?: RuntimeMcpBalanceGain | null;
}

/** Everything a treasury view needs about one instance, in one read. */
export interface RuntimeMcpTreasury {
  instance: {
    name: string;
    /** Operator-written description of the instance; empty when none. */
    description: string;
  };
  /** Mode the balances and positions were read in. */
  mode: RuntimeMode;
  /** Mode the engine is trading in right now; can differ from `mode`. */
  activeMode: RuntimeMode;
  source: RuntimeMcpBalanceSource;
  generatedAt: string;
  /** Summed over the accounts included in accounting. */
  balance: RuntimeMcpBalance;
  openPositions: RuntimeMcpOpenPositionsSummary;
  /** Present when a range was requested: summed gain of the accounts that have one. */
  gain?: RuntimeMcpBalanceGain | null;
  accounts: RuntimeMcpTreasuryAccount[];
  /** Live mode: slugs of accounts whose balance is the stored fallback, not refreshed this call. */
  staleAccounts: string[];
}

/** Builds the treasury view from the combined dashboard state; pure. */
function createTreasury(params: {
  accounts: readonly RuntimeAccountConfig[];
  activeMode: RuntimeMode;
  dashboardState: RuntimeDashboardState;
  description?: string;
  generatedAt?: Date;
  instanceName: string;
  mode: RuntimeMode;
}): RuntimeMcpTreasury {
  const summaries = params.dashboardState.accountSummaries ?? [];
  const openPositions = (params.dashboardState.openPositions ?? []).filter(
    (position) => !position.closed,
  );
  const configBySlug = new Map(
    params.accounts.map((account) => [account.slug, account]),
  );

  return {
    accounts: summaries.flatMap((summary) => {
      const account = configBySlug.get(summary.slug);
      if (!account) return [];
      const { balance, liveBalance } = runtimeMcpBalanceSummary.account(summary);
      return [
        {
          ...runtimeMcpAccountProfile.profile(account),
          balance,
          liveBalance,
          openPositions: runtimeMcpOpenPositions.summarize(
            openPositions.filter((position) => position.account === summary.slug),
          ),
        },
      ];
    }),
    activeMode: params.activeMode,
    balance: runtimeMcpBalanceSummary.balance(params.dashboardState.balances),
    generatedAt: (params.generatedAt ?? new Date()).toISOString(),
    instance: {
      description: params.description?.trim() ?? "",
      name: params.instanceName,
    },
    mode: params.mode,
    openPositions: runtimeMcpOpenPositions.summarize(openPositions),
    source: runtimeMcpBalanceSummary.source(params.mode),
    staleAccounts: runtimeMcpBalanceSummary.staleAccounts(summaries),
  };
}

/**
 * Reads the treasury view for the requested mode. With `start`/`end`, adds
 * each account's balance gain over that range from its daily snapshots.
 */
async function read(params: {
  instanceName: string;
  requestedMode: unknown;
  start?: unknown;
  end?: unknown;
}): Promise<RuntimeMcpTreasury> {
  // Checked before any disk or exchange read.
  const range =
    params.start === undefined && params.end === undefined
      ? null
      : runtimeMcpBalanceGain.resolveRange(params.start, params.end);
  const scope = await runtimeMcpAccountScope.resolve({
    defaultMode: "active",
    requestedMode: params.requestedMode,
  });
  const [catalog, dashboardState] = await Promise.all([
    runtimeStorage.catalog.ensure(),
    runtimeDashboard.state.buildCombined({
      accountSlugs: scope.accounts.map((account) => account.slug),
      // Balances and open positions only: closed-trade history is not read.
      history: false,
      mode: scope.mode,
    }),
  ]);
  const treasury = createTreasury({
    accounts: scope.accounts,
    activeMode: scope.activeMode,
    dashboardState,
    description: catalog.config.management.description,
    instanceName: params.instanceName,
    mode: scope.mode,
  });
  if (!range) return treasury;

  // PROD:MCP_TREASURY_GAIN — per-account daily snapshots of the read's mode.
  const today = new Date().toISOString().slice(0, 10);
  const accounts = await Promise.all(
    treasury.accounts.map(async (account) => ({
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
    ...treasury,
    accounts,
    gain: runtimeMcpBalanceGain.combine(accounts.map((account) => account.gain)),
  };
}

const runtimeMcpTreasury = { create: createTreasury, read } as const;

export default runtimeMcpTreasury;
