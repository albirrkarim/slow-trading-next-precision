import { afterEach, describe, expect, it, vi } from "vitest";

import mcpServer from "@/lib/mcp-server";
import mcpSchema from "@/lib/system/mcp/schema";
import type { RuntimeMcpAuthenticatedToken } from "@/lib/system/mcp/types";
import type {
  RuntimeMcpPermission,
  RuntimeMcpTokenRecord,
} from "@/lib/system/runtime/types";

const tools = mcpServer.tools;

function authWith(permissions: RuntimeMcpPermission[]): RuntimeMcpAuthenticatedToken {
  const token: RuntimeMcpTokenRecord = {
    createdAt: 1,
    enabled: true,
    id: "tok",
    name: "test",
    permissions,
    tokenHash: "hash",
    tokenSecretEncrypted: "enc",
  };
  return { permissions: new Set(permissions), token };
}

const call = (name: string, args: Record<string, unknown>, permissions: RuntimeMcpPermission[]) =>
  tools.call({ arguments: args, auth: authWith(permissions), name });

describe("MCP tool registry", () => {
  afterEach(() => {
    tools.resetOverrides();
  });

  it("registers every tool once, each with its own handler and permissions", () => {
    const catalog = tools.catalog();
    const names = catalog.map((tool) => tool.name);

    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(
      expect.arrayContaining(["balance_read", "treasury_read", "trade_history_read", "finance_summary", "monitoring_snapshot_read", "engine_state_read", "tags_list", "backtest_runs_list"]),
    );
    expect(catalog.every((tool) => tool.permissions.length > 0)).toBe(true);
    expect(() =>
      tools.register([
        { description: "", handler: () => null, inputSchema: mcpSchema.object(), name: "balance_read", permissions: ["balance.read"] },
      ]),
    ).toThrow(/already registered/);
  });

  it("requires every listed permission: treasury_read needs balance and trade history", async () => {
    // PROD:MCP_TREASURY
    const balanceOnly = authWith(["balance.read"]);
    expect(tools.list(balanceOnly).map((tool) => tool.name)).toEqual(["balance_read"]);
    await expect(call("treasury_read", {}, ["balance.read"])).rejects.toThrow(
      "missing permission: trade_history.read",
    );

    const both = tools.list(authWith(["balance.read", "trade_history.read"])).map((tool) => tool.name);
    expect(both).toEqual(expect.arrayContaining(["balance_read", "treasury_read", "finance_summary"]));
  });

  it("rejects arguments the tool's schema does not allow before the handler runs", async () => {
    // PROD:MCP_ARGUMENT_VALIDATION
    const handler = vi.fn().mockReturnValue({ ok: true });
    tools.overrideHandler("finance_summary", handler);
    const finance = (args: Record<string, unknown>) => call("finance_summary", args, ["trade_history.read"]);

    await expect(finance({ end: "2026-11-30", gainStart: "2026-11-01", start: "2026-11-01" })).rejects.toThrow(
      'Unknown argument "gainStart". Expected: start, end, mode.',
    );
    await expect(finance({ start: "2026-11-01" })).rejects.toThrow('Missing required argument "end".');
    await expect(finance({ end: 20261130, start: "2026-11-01" })).rejects.toThrow('"end" must be string, got number');
    await expect(finance({ end: "2026-11-30", mode: "paper", start: "2026-11-01" })).rejects.toThrow(
      '"mode" must be one of: active, live, sandbox',
    );
    expect(handler).not.toHaveBeenCalled();

    await expect(finance({ end: "2026-11-30", mode: "sandbox", start: "2026-11-01" })).resolves.toEqual({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("recognizes real UTC calendar dates only", () => {
    expect(mcpSchema.isDay("2026-11-30")).toBe(true);
    expect(mcpSchema.isDay("2026-02-30")).toBe(false);
    expect(mcpSchema.isDay("30-11-2026")).toBe(false);
    expect(mcpSchema.isDay(20261130)).toBe(false);
  });
});
