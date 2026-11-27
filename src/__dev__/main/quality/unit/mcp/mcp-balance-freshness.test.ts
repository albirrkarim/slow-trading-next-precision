import { describe, expect, it } from "vitest";

import type {
  RuntimeDashboardAccountSummary,
  RuntimeDashboardState,
} from "@/lib/system/dashboard/types";
import runtimeMcpBalanceSummary from "@/lib/system/mcp/balance-summary";

// PROD:MCP_BALANCE

const balances = {
  availableQuoteAsset: 100,
  lockedQuoteAsset: 0,
  reservedQuoteAsset: 0,
  safeHaven: 0,
  spendableQuoteAsset: 100,
  startingBalanceUSDT: 100,
} as RuntimeDashboardState["balances"];

function account(
  slug: string,
  liveBalance?: RuntimeDashboardAccountSummary["liveBalance"],
): RuntimeDashboardAccountSummary {
  return { accountingEnabled: true, activeMode: "live", balances, enabled: true, liveBalance, name: slug, slug };
}

function summarize(accounts: RuntimeDashboardAccountSummary[]) {
  return runtimeMcpBalanceSummary.create({
    activeMode: "live",
    dashboardState: { accountSummaries: accounts, balances } as RuntimeDashboardState,
    instanceName: "PRECISION",
    mode: "live",
  });
}

describe("balance_read live freshness", () => {
  it("reports per account whether the balance was refreshed, when it was last checked and why it failed", () => {
    const checkedAt = Date.UTC(2026, 9, 16, 1, 0, 0);
    const summary = summarize([
      account("main", { checkedAt, refreshed: true }),
      account("second", {
        checkedAt: checkedAt - 3_600_000,
        error: "Invalid API-key, IP, or permissions for action",
        refreshed: false,
      }),
      account("third", { checkedAt: null, refreshed: false }),
    ]);

    expect(summary.accounts.map((item) => item.liveBalance)).toEqual([
      { lastCheckedAt: "2026-10-16T01:00:00.000Z", refreshed: true },
      {
        error: "Invalid API-key, IP, or permissions for action",
        lastCheckedAt: "2026-10-16T00:00:00.000Z",
        refreshed: false,
      },
      { lastCheckedAt: null, refreshed: false },
    ]);
    expect(summary.staleAccounts).toEqual(["second", "third"]);
  });

  it("carries the engine mode, description, strategy notes and the new-entries switch", () => {
    const summary = runtimeMcpBalanceSummary.create({
      activeMode: "sandbox",
      dashboardState: {
        accountSummaries: [
          account("main"),
          { ...account("second"), enabled: false },
        ],
        accounts: [
          { slug: "main", trading: { notes: "  Level 1-3\nMax loss $20 " } },
          { slug: "second", trading: {} },
        ],
        balances,
        config: { description: " Small bullet, high rate. " },
      } as unknown as RuntimeDashboardState,
      instanceName: "PRECISION",
      mode: "live",
    });

    // A live balance read from an engine that only trades in sandbox.
    expect(summary.mode).toBe("live");
    expect(summary.activeMode).toBe("sandbox");
    expect(summary.description).toBe("Small bullet, high rate.");
    expect(
      summary.accounts.map((item) => [item.slug, item.entriesEnabled, item.strategyNotes]),
    ).toEqual([
      ["main", true, "Level 1-3\nMax loss $20"],
      ["second", false, ""],
    ]);
  });

  it("summarizes open positions overall and per account without adding them to total asset", () => {
    const seenAt = Date.UTC(2026, 10, 27, 10, 0, 0);
    const position = (slug: string, netUsdt: number, marginUsdt: number, lastUpdated?: number) => ({
      account: slug,
      direction: netUsdt < 0 ? "SHORT" : "LONG",
      symbol: netUsdt < 0 ? "sui" : "SOL",
      exposure: { marginUsdt },
      lastMonitoringStage: lastUpdated ? { lastUpdated, reason: "", stage: "standard" } : undefined,
      pnl: { netPct: netUsdt * 2, netUsdt },
    });
    const summary = runtimeMcpBalanceSummary.create({
      activeMode: "sandbox",
      dashboardState: {
        accountSummaries: [account("main"), account("second")],
        balances,
        openPositions: [
          position("main", 1.5, 10, seenAt - 60_000),
          position("main", -0.4, 15, seenAt),
          // Already closed rows never count.
          { ...position("second", 9, 9), closed: { t: seenAt } },
        ],
      } as unknown as RuntimeDashboardState,
      instanceName: "PRECISION",
      mode: "sandbox",
    });

    expect(summary.openPositions).toEqual({
      count: 2,
      marginUsdt: 25,
      // Listed biggest loss first.
      positions: [
        { account: "main", direction: "SHORT", marginUsdt: 15, pct: -0.8, symbol: "SUI", unrealizedUsdt: -0.4 },
        { account: "main", direction: "LONG", marginUsdt: 10, pct: 3, symbol: "SOL", unrealizedUsdt: 1.5 },
      ],
      unrealizedUsdt: 1.1,
      updatedAt: "2026-11-27T10:00:00.000Z",
    });
    expect(summary.accounts.map((item) => item.openPositions)).toEqual([
      summary.openPositions,
      { count: 0, marginUsdt: 0, positions: [], unrealizedUsdt: 0, updatedAt: null },
    ]);
    // Unrealized P&L stays out of total asset.
    expect(summary.balance.totalAsset).toBe(100);
  });

  it("omits freshness for sandbox accounts", () => {
    const summary = summarize([account("main")]);

    expect(summary.accounts[0].liveBalance).toBeUndefined();
    expect(summary.staleAccounts).toEqual([]);
  });
});
