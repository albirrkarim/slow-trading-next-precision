import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeContext, RuntimeEntryDecision } from "@/lib/precision/types";
import productionFactory from "@/lib/production/factory";
import { tradeNotif } from "@/lib/system/notification";
import { runtimeLogs, runtimeStorage } from "@/lib/system/storage";
import entryAction from "@/lib/system/trading/entry-action";

// PROD:ACTION_REFUSAL_REASON — an entry the environment turns down, or an
// order that fails, says why and a failed order reaches the Error Logs.

function decision(symbol = "LINK"): RuntimeEntryDecision {
  return { accountSlug: "second", direction: "SHORT", manual: true, message: "manual", symbol, type: "entry" } as RuntimeEntryDecision;
}

function context(price = 9.18): RuntimeContext {
  return { state: { markPriceMap: { LINK: { price } }, mode: "live", openPositions: [] } } as unknown as RuntimeContext;
}

function handlers(mode: "live" | "sandbox" = "sandbox") {
  const runtimes = new Map([["second", { mode }]]);
  return productionFactory.handlers(runtimes as never, async () => undefined);
}

function persisted(options: { symbols?: string[]; minPrice?: number; blackSwan?: unknown } = {}) {
  vi.spyOn(runtimeStorage.status, "load").mockResolvedValue({ blackSwan: options.blackSwan } as never);
  vi.spyOn(runtimeStorage.catalog, "load").mockResolvedValue({
    config: { management: { symbols: options.symbols ?? ["LINK"] }, runtime: { autoRemoveSymbolMinPrice: options.minPrice ?? 0 } },
  } as never);
}

describe("why an entry was not opened", () => {
  afterEach(() => vi.restoreAllMocks());

  it("names what the environment check refused", async () => {
    persisted();
    const allowed = decision();
    expect(await handlers().onActionEnvGuard?.(allowed, context())).toBe(true);
    expect(allowed.blockReason).toBeUndefined();

    const unknownAccount = { ...decision(), accountSlug: "ghost" };
    expect(await handlers().onActionEnvGuard?.(unknownAccount, context())).toBe(false);
    expect(unknownAccount.blockReason).toMatch(/Account ghost is not running in the engine/);

    persisted({ symbols: ["BTC"] });
    const notListed = decision();
    expect(await handlers().onActionEnvGuard?.(notListed, context())).toBe(false);
    expect(notListed.blockReason).toMatch(/LINK is not in the engine's coin list/);

    persisted({ minPrice: 10 });
    const cheap = decision();
    expect(await handlers().onActionEnvGuard?.(cheap, context())).toBe(false);
    expect(cheap.blockReason).toMatch(/LINK at 9.18 is below the minimum coin price 10/);
  });

  it("keeps a failed order's own message and writes it to the error log", async () => {
    const failure = new Error("Failed to configure futures leverage for LINKUSDT at 30x (account second): -4028 Leverage 30 is not valid");
    vi.spyOn(entryAction, "executeWithReason").mockImplementation(() => {
      throw failure;
    });
    const appendError = vi.spyOn(runtimeLogs, "appendError").mockResolvedValue({} as never);
    const failed = vi.spyOn(tradeNotif, "failed").mockResolvedValue(undefined as never);

    const refused = decision();
    expect(await handlers().onAction(refused, context())).toBeNull();
    expect(refused.blockReason).toBe(`The order failed: ${failure.message}`);
    expect(appendError).toHaveBeenCalledWith({
      details: { account: "second", mode: "sandbox", symbol: "LINK" },
      error: failure,
      source: "runtime.action.entry",
    });
    // The failure notification still carries the thrown error itself.
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ error: failure }));
  });

  it("keeps an entry gate's reason as it was, without an error log", async () => {
    vi.spyOn(entryAction, "executeWithReason").mockReturnValue({ blockReason: "Not enough spendable balance.", position: null } as never);
    const appendError = vi.spyOn(runtimeLogs, "appendError").mockResolvedValue({} as never);
    const skipped = decision();
    expect(await handlers().onAction(skipped, context())).toBeNull();
    expect(skipped.blockReason).toBe("Not enough spendable balance.");
    expect(appendError).not.toHaveBeenCalled();
  });
});
