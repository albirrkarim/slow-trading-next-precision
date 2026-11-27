import type { RuntimeMode } from "../storage/runtime";
import type { RuntimeMcpBalanceGain } from "./balance-gain";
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

/** Most positions listed in one open-positions summary; totals always cover all of them. */
const MAX_LISTED_POSITIONS = 50;

/** One open position inside an open-positions summary. */
export interface RuntimeMcpOpenPosition {
  account: string;
  /** Base symbol, e.g. `SOL`. */
  symbol: string;
  direction: "LONG" | "SHORT";
  marginUsdt: number;
  /** Fee-aware unrealized net P&L. */
  unrealizedUsdt: number;
  /** Fee-aware unlevered net P&L percent of the position; null when not measured yet. */
  pct: number | null;
}

/** Open positions of one account, or of every included account, in the read's mode. */
export interface RuntimeMcpOpenPositionsSummary {
  count: number;
  /** Margin committed to them; the same money as `balance.locked`. */
  marginUsdt: number;
  /**
   * Sum of their fee-aware unrealized net P&L. Not part of `totalAsset`:
   * floating equity is `totalAsset + unrealizedUsdt`.
   */
  unrealizedUsdt: number;
  /** ISO time of the newest monitoring pass behind those P&L figures; null when unknown or none open. */
  updatedAt: string | null;
  /** The positions, biggest loss first; at most `MAX_LISTED_POSITIONS`. */
  positions: RuntimeMcpOpenPosition[];
}

export interface RuntimeMcpAccountBalanceSummary {
  balance: RuntimeMcpBalance;
  /**
   * The account's "New entries" switch: false stops new positions only —
   * open positions are still managed.
   */
  entriesEnabled: boolean;
  /**
   * Change of this account's total asset over the requested range; present
   * only when `gainStart`/`gainEnd` were given, null when it has no baseline.
   */
  gain?: RuntimeMcpBalanceGain | null;
  /** Present in live mode only. */
  liveBalance?: RuntimeMcpLiveBalanceFreshness;
  mode: RuntimeMode;
  name: string;
  openPositions: RuntimeMcpOpenPositionsSummary;
  slug: RuntimeDashboardAccountSummary["slug"];
  /** Operator-written strategy notes of the account; empty when none. */
  strategyNotes: string;
}

export interface RuntimeMcpBalanceSummary {
  accounts: RuntimeMcpAccountBalanceSummary[];
  /**
   * Mode the engine is trading in right now. `mode` is only the balance
   * source of this read, so a live balance can come from a sandbox engine.
   */
  activeMode: RuntimeMode;
  balance: RuntimeMcpBalance;
  /** Operator-written description of the instance; empty when none. */
  description: string;
  /**
   * Summed gain of the accounts that have one; present only when
   * `gainStart`/`gainEnd` were given.
   */
  gain?: RuntimeMcpBalanceGain | null;
  equations: {
    available: string;
    spendable: string;
    totalAsset: string;
  };
  generatedAt: string;
  instanceName: string;
  meanings: Record<keyof RuntimeMcpBalanceSummary["balance"], string>;
  mode: RuntimeMode;
  openPositions: RuntimeMcpOpenPositionsSummary;
  source: "live_exchange_with_persisted_fallback" | "sandbox_simulation";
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

/** Sums count, margin and unrealized net P&L over open positions. */
function summarizeOpenPositions(
  positions: RuntimeDashboardState["openPositions"],
): RuntimeMcpOpenPositionsSummary {
  const updatedAt = positions.reduce(
    (latest, position) =>
      Math.max(latest, Number(position.lastMonitoringStage?.lastUpdated) || 0),
    0,
  );

  const listed = positions
    .map((position): RuntimeMcpOpenPosition => {
      const pct = Number(position.pnl?.netPct);
      return {
        account: position.account,
        direction: position.direction === "SHORT" ? "SHORT" : "LONG",
        marginUsdt: roundUsdt(Number(position.exposure?.marginUsdt) || 0),
        pct: Number.isFinite(pct) ? Number(pct.toFixed(4)) : null,
        symbol: String(position.symbol ?? "").toUpperCase(),
        unrealizedUsdt: roundUsdt(Number(position.pnl?.netUsdt) || 0),
      };
    })
    .sort((left, right) => left.unrealizedUsdt - right.unrealizedUsdt)
    .slice(0, MAX_LISTED_POSITIONS);

  return {
    count: positions.length,
    positions: listed,
    marginUsdt: roundUsdt(
      positions.reduce(
        (total, position) => total + (Number(position.exposure?.marginUsdt) || 0),
        0,
      ),
    ),
    unrealizedUsdt: roundUsdt(
      positions.reduce(
        (total, position) => total + (Number(position.pnl?.netUsdt) || 0),
        0,
      ),
    ),
    updatedAt: updatedAt > 0 ? new Date(updatedAt).toISOString() : null,
  };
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

/** Creates an agent-readable balance contract from the canonical dashboard balance state. */
function createBalanceSummary(params: {
  activeMode: RuntimeMode;
  dashboardState: RuntimeDashboardState;
  generatedAt?: Date;
  instanceName: string;
  mode: RuntimeMode;
}): RuntimeMcpBalanceSummary {
  const balances = params.dashboardState.balances;
  const summaries = params.dashboardState.accountSummaries ?? [];
  const openPositions = (params.dashboardState.openPositions ?? []).filter(
    (position) => !position.closed,
  );
  const notesBySlug = new Map(
    (params.dashboardState.accounts ?? []).map((account) => [
      account.slug,
      account.trading?.notes ?? "",
    ]),
  );

  return {
    accounts: summaries.map((account) => ({
      balance: createBalance(account.balances),
      entriesEnabled: account.enabled,
      liveBalance: toFreshness(account.liveBalance),
      mode: account.activeMode,
      name: account.name,
      openPositions: summarizeOpenPositions(
        openPositions.filter((position) => position.account === account.slug),
      ),
      slug: account.slug,
      strategyNotes: notesBySlug.get(account.slug)?.trim() ?? "",
    })),
    activeMode: params.activeMode,
    balance: createBalance(balances),
    description: params.dashboardState.config?.description?.trim() ?? "",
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
    openPositions: summarizeOpenPositions(openPositions),
    source:
      params.mode === "live"
        ? "live_exchange_with_persisted_fallback"
        : "sandbox_simulation",
    sourceMeaning:
      params.mode === "live"
        ? "Each call attempts to refresh available from the live exchange; if that read fails, PRECISION retains the latest persisted balance while logging the exchange error. Each account's liveBalance says whether this call refreshed it (refreshed), when the exchange was last read successfully (lastCheckedAt) and why this read failed (error); staleAccounts lists accounts showing the stored fallback. Reserved, Safe Haven, and locked values come from PRECISION state."
        : "All fields come from the selected sandbox simulation state; no exchange balance is queried.",
    staleAccounts: summaries
      .filter((account) => account.liveBalance && !account.liveBalance.refreshed)
      .map((account) => account.slug),
  };
}

const runtimeMcpBalanceSummary = { create: createBalanceSummary } as const;

export default runtimeMcpBalanceSummary;
