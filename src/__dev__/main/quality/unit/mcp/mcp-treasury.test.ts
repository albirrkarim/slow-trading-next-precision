import { describe, expect, it } from "vitest";

import type {
  RuntimeDashboardAccountSummary,
  RuntimeDashboardState,
} from "@/lib/system/dashboard/types";
import runtimeMcpTreasury from "@/lib/system/mcp/treasury";
import type { RuntimeAccountConfig } from "@/lib/system/runtime/types";

// PROD:MCP_TREASURY

const balances = {
  availableQuoteAsset: 100,
  lockedQuoteAsset: 25,
  reservedQuoteAsset: 0,
  safeHaven: 0,
  spendableQuoteAsset: 100,
  startingBalanceUSDT: 100,
} as RuntimeDashboardState["balances"];

const summary = (slug: string): RuntimeDashboardAccountSummary => ({
  accountingEnabled: true,
  activeMode: "sandbox",
  balances,
  enabled: true,
  name: slug,
  slug,
});

const config = (slug: string, overrides: Partial<RuntimeAccountConfig> = {}) =>
  ({
    accountingEnabled: true,
    description: "private@example.com",
    enabled: true,
    name: slug,
    slug,
    trading: {},
    type: "binance",
    ...overrides,
  }) as unknown as RuntimeAccountConfig;

const seenAt = Date.UTC(2026, 10, 27, 10, 0, 0);
const position = (slug: string, netUsdt: number, marginUsdt: number, lastUpdated?: number) => ({
  account: slug,
  direction: netUsdt < 0 ? "SHORT" : "LONG",
  exposure: { marginUsdt },
  lastMonitoringStage: lastUpdated ? { lastUpdated, reason: "", stage: "standard" } : undefined,
  pnl: { netPct: netUsdt * 2, netUsdt },
  symbol: netUsdt < 0 ? "sui" : "SOL",
});

function create(openPositions: unknown[] = []) {
  return runtimeMcpTreasury.create({
    accounts: [
      config("main", { trading: { notes: "  Level 1-3\nMax loss $20 " } } as Partial<RuntimeAccountConfig>),
      config("second", { enabled: false }),
    ],
    activeMode: "sandbox",
    dashboardState: {
      accountSummaries: [summary("main"), summary("second")],
      balances,
      openPositions,
    } as unknown as RuntimeDashboardState,
    description: " Small bullet, high rate. ",
    instanceName: "PRECISION",
    mode: "live",
  });
}

describe("treasury_read", () => {
  it("describes the instance and each account's profile without the private description", () => {
    const treasury = create();

    expect(treasury.instance).toEqual({ description: "Small bullet, high rate.", name: "PRECISION" });
    // A live balance read from an engine that only trades in sandbox.
    expect(treasury.mode).toBe("live");
    expect(treasury.activeMode).toBe("sandbox");
    expect(treasury.balance.totalAsset).toBe(125);
    expect(
      treasury.accounts.map((account) => [account.slug, account.entriesEnabled, account.accountingEnabled, account.strategyNotes]),
    ).toEqual([
      ["main", true, true, "Level 1-3\nMax loss $20"],
      ["second", false, true, ""],
    ]);
    // PROD:MCP_ACCOUNT_IDENTITY_REDACTION
    expect(JSON.stringify(treasury)).not.toContain("private@example.com");
    // No range was requested, so no gain is reported.
    expect(treasury).not.toHaveProperty("gain");
  });

  it("summarizes open positions overall and per account without adding them to total asset", () => {
    const treasury = create([
      position("main", 1.5, 10, seenAt - 60_000),
      position("main", -0.4, 15, seenAt),
      // Already closed rows never count.
      { ...position("second", 9, 9), closed: { t: seenAt } },
    ]);

    expect(treasury.openPositions).toEqual({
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
    expect(treasury.accounts.map((account) => account.openPositions)).toEqual([
      treasury.openPositions,
      { count: 0, marginUsdt: 0, positions: [], unrealizedUsdt: 0, updatedAt: null },
    ]);
    // Unrealized P&L stays out of total asset.
    expect(treasury.balance.totalAsset).toBe(125);
  });
});
