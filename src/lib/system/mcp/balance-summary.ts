import type { RuntimeMode } from "../storage/runtime";
import type {
  RuntimeDashboardAccountSummary,
  RuntimeDashboardState,
} from "../dashboard/types";

// PROD:MCP_BALANCE

export interface RuntimeMcpBalance {
  available: number;
  currency: "USDT";
  locked: number;
  reserved: number;
  safeHaven: number;
  spendable: number;
  totalAsset: number;
}

/** Live only: whether this account's available balance was read from the exchange just now. */
export interface RuntimeMcpLiveBalanceFreshness {
  /** ISO time the exchange balance was last read successfully; null when never. */
  lastCheckedAt: string | null;
  /** Why this call's exchange read failed, when it failed. */
  error?: string;
  /** True when available was read from the exchange during this call. */
  refreshed: boolean;
}

export interface RuntimeMcpAccountBalanceSummary {
  balance: RuntimeMcpBalance;
  /** Present in live mode only. */
  liveBalance?: RuntimeMcpLiveBalanceFreshness;
  mode: RuntimeMode;
  name: string;
  slug: RuntimeDashboardAccountSummary["slug"];
}

export type RuntimeMcpBalanceSource =
  | "live_exchange_with_persisted_fallback"
  | "sandbox_simulation";

export interface RuntimeMcpBalanceSummary {
  accounts: RuntimeMcpAccountBalanceSummary[];
  /**
   * Mode the engine is trading in right now. `mode` is only the balance
   * source of this read, so a live balance can come from a sandbox engine.
   */
  activeMode: RuntimeMode;
  balance: RuntimeMcpBalance;
  equations: {
    available: string;
    spendable: string;
    totalAsset: string;
  };
  generatedAt: string;
  instanceName: string;
  meanings: Record<keyof RuntimeMcpBalance, string>;
  mode: RuntimeMode;
  source: RuntimeMcpBalanceSource;
  sourceMeaning: string;
  /** Live mode: slugs of accounts whose balance is the stored fallback, not refreshed this call. */
  staleAccounts: string[];
}

function toFreshness(
  liveBalance: RuntimeDashboardAccountSummary["liveBalance"],
): RuntimeMcpLiveBalanceFreshness | undefined {
  if (!liveBalance) return undefined;

  return {
    ...(liveBalance.error ? { error: liveBalance.error } : {}),
    lastCheckedAt:
      liveBalance.checkedAt === null
        ? null
        : new Date(liveBalance.checkedAt).toISOString(),
    refreshed: liveBalance.refreshed,
  };
}

function roundUsdt(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(6));
}

/** Converts dashboard balance fields into the canonical MCP balance object. */
function createBalance(
  balances: RuntimeDashboardState["balances"],
): RuntimeMcpBalance {
  return {
    available: roundUsdt(balances.availableQuoteAsset),
    currency: "USDT",
    locked: roundUsdt(balances.lockedQuoteAsset),
    reserved: roundUsdt(balances.reservedQuoteAsset),
    safeHaven: roundUsdt(balances.safeHaven),
    spendable: roundUsdt(balances.spendableQuoteAsset),
    totalAsset: roundUsdt(
      balances.availableQuoteAsset + balances.lockedQuoteAsset,
    ),
  };
}

/** One account's balance and live freshness from its dashboard summary. */
function createAccountBalance(
  account: RuntimeDashboardAccountSummary,
): RuntimeMcpAccountBalanceSummary {
  return {
    balance: createBalance(account.balances),
    liveBalance: toFreshness(account.liveBalance),
    mode: account.activeMode,
    name: account.name,
    slug: account.slug,
  };
}

/** Slugs of live accounts showing the stored fallback instead of a fresh exchange read. */
function staleAccounts(
  summaries: readonly RuntimeDashboardAccountSummary[],
): string[] {
  return summaries
    .filter((account) => account.liveBalance && !account.liveBalance.refreshed)
    .map((account) => account.slug);
}

function sourceOf(mode: RuntimeMode): RuntimeMcpBalanceSource {
  return mode === "live"
    ? "live_exchange_with_persisted_fallback"
    : "sandbox_simulation";
}

/** Creates an agent-readable balance contract from the canonical dashboard balance state. */
function createBalanceSummary(params: {
  activeMode: RuntimeMode;
  dashboardState: RuntimeDashboardState;
  generatedAt?: Date;
  instanceName: string;
  mode: RuntimeMode;
}): RuntimeMcpBalanceSummary {
  const summaries = params.dashboardState.accountSummaries ?? [];

  return {
    accounts: summaries.map(createAccountBalance),
    activeMode: params.activeMode,
    balance: createBalance(params.dashboardState.balances),
    equations: {
      available: "available = spendable + reserved + safeHaven",
      spendable: "spendable = max(0, available - reserved - safeHaven)",
      totalAsset: "totalAsset = available + locked",
    },
    generatedAt: (params.generatedAt ?? new Date()).toISOString(),
    instanceName: params.instanceName,
    meanings: {
      available:
        "Free quote balance before PRECISION's virtual reserve subtraction. In live mode this is the exchange free USDT balance, so active-position margin is already excluded.",
      currency: "Unit used by every numeric field in balance.",
      locked:
        "Margin currently committed to active open positions. Do not subtract it from available again.",
      reserved:
        "Virtual portion of available reserved for configured averaging/watch steps on open positions.",
      safeHaven:
        "Virtual protected portion of available kept outside trading spendable capital and intended for capital protection or withdrawal.",
      spendable:
        "Virtual amount available for new entries or unreserved bailout work after reserved and Safe Haven amounts are removed.",
      totalAsset:
        "Available plus locked margin. This is not floating equity and does not add unrealized P&L from open positions.",
    },
    mode: params.mode,
    source: sourceOf(params.mode),
    sourceMeaning:
      params.mode === "live"
        ? "Each call attempts to refresh available from the live exchange; if that read fails, PRECISION retains the latest persisted balance while logging the exchange error. Each account's liveBalance says whether this call refreshed it (refreshed), when the exchange was last read successfully (lastCheckedAt) and why this read failed (error); staleAccounts lists accounts showing the stored fallback. Reserved, Safe Haven, and locked values come from PRECISION state."
        : "All fields come from the selected sandbox simulation state; no exchange balance is queried.",
    staleAccounts: staleAccounts(summaries),
  };
}

const runtimeMcpBalanceSummary = {
  account: createAccountBalance,
  balance: createBalance,
  create: createBalanceSummary,
  source: sourceOf,
  staleAccounts,
} as const;

export default runtimeMcpBalanceSummary;
