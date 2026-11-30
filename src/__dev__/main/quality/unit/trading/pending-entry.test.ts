import { describe, expect, it } from "vitest";

import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import pendingEntry, { type PendingEntry, type PendingEntryInput } from "@/lib/system/trading/pending-entry";

// PROD:PENDING_ENTRY

const NOW = Date.UTC(2026, 10, 29, 12, 0);
const HOUR = 3_600_000;

function input(patch: Partial<PendingEntryInput> = {}): PendingEntryInput {
  return {
    account: "main",
    adversePct: 0.5,
    dir: "SHORT",
    entry: 70,
    favorPct: 1,
    from: NOW + HOUR,
    leverage: 4,
    marginUsdt: 20,
    sl: 71,
    symbol: "SOL",
    to: NOW + 5 * HOUR,
    tp: 68,
    trading: { notes: "", takeProfitPercent: 0 } as RuntimeAccountTradingConfig,
    ...patch,
  };
}

function armed(patch: Partial<PendingEntryInput> = {}, mode: "live" | "sandbox" = "sandbox"): PendingEntry {
  return pendingEntry.create(input(patch), mode, NOW);
}

describe("pending entry", () => {
  it("builds the trigger area from the profit-side and adverse-side tolerances", () => {
    // SHORT: profit side is below the entry, adverse side above it.
    const short = pendingEntry.band({ adversePct: 0.5, dir: "SHORT", entry: 70, favorPct: 1 });
    expect(short.low).toBeCloseTo(69.3);
    expect(short.high).toBeCloseTo(70.35);
    // LONG mirrors it.
    const long = pendingEntry.band({ adversePct: 0.5, dir: "LONG", entry: 70, favorPct: 1 });
    expect(long.low).toBeCloseTo(69.65);
    expect(long.high).toBeCloseTo(70.7);
  });

  it("refuses to arm a request that could never work", () => {
    expect(pendingEntry.invalidReason(input(), NOW)).toBeUndefined();
    expect(pendingEntry.invalidReason(input({ adversePct: 0, favorPct: 0 }), NOW)).toMatch(/at least one tolerance above 0/);
    expect(pendingEntry.invalidReason(input({ favorPct: 11 }), NOW)).toMatch(/Profit-side tolerance/);
    expect(pendingEntry.invalidReason(input({ from: NOW - 2 * HOUR, to: NOW - 1 }), NOW)).toMatch(/window has already ended/);
    expect(pendingEntry.invalidReason(input({ from: NOW + 6 * HOUR }), NOW)).toMatch(/must end after it starts/);
    expect(pendingEntry.invalidReason(input({ marginUsdt: 0 }), NOW)).toMatch(/Margin must be at least/);
    // TP and SL must sit outside the trigger area, on their own sides.
    expect(pendingEntry.invalidReason(input({ tp: 69.5 }), NOW)).toMatch(/Take profit 69.5 must be below the trigger area/);
    expect(pendingEntry.invalidReason(input({ sl: 70.2 }), NOW)).toMatch(/Stop loss 70.2 must be above the trigger area/);
    expect(pendingEntry.invalidReason(input({ dir: "LONG", sl: 68, tp: 72 }), NOW)).toBeUndefined();
    // BOTH:PLAN_TP_RETRACE_PCT — the retrace line must stay short of the take
    // profit wherever in the trigger area the entry fills.
    expect(pendingEntry.invalidReason(input({ tpRetracePct: 1 }), NOW)).toBeUndefined();
    expect(pendingEntry.invalidReason(input({ tpRetracePct: 2 }), NOW)).toMatch(/at or beyond the take profit 68/);
    expect(pendingEntry.invalidReason(input({ tpRetracePct: 0 }), NOW)).toBeUndefined();
    expect(pendingEntry.invalidReason(input({ tpRetracePct: 100 }), NOW)).toMatch(/above 0 and below 100/);
  });

  it("waits outside the window or the area, opens inside both, and expires after the window", () => {
    const entry = armed();
    const at = (now: number, price: number | undefined) => pendingEntry.evaluate({ entry, mode: "sandbox", now, price });

    // Before the window, even with the price inside the area.
    expect(at(NOW, 70)).toEqual({ action: "wait" });
    // Inside the window: outside the area, on either side, it keeps waiting.
    expect(at(NOW + 2 * HOUR, 69.2)).toEqual({ action: "wait" });
    expect(at(NOW + 2 * HOUR, 70.4)).toEqual({ action: "wait" });
    expect(at(NOW + 2 * HOUR, undefined)).toEqual({ action: "wait" });
    expect(at(NOW + 2 * HOUR, 69.4)).toEqual({ action: "open" });
    expect(at(NOW + 2 * HOUR, 70.3)).toEqual({ action: "open" });
    expect(at(NOW + 5 * HOUR + 1, 70)).toMatchObject({ action: "end", status: "expired" });
  });

  it("never opens in a mode other than the one it was armed in", () => {
    const entry = armed({}, "sandbox");
    // Price and time are both right, but the engine now runs live.
    const verdict = pendingEntry.evaluate({ entry, mode: "live", now: NOW + 2 * HOUR, price: 70 });
    expect(verdict).toMatchObject({ action: "end", status: "cancelled" });
    expect(verdict.action === "end" && verdict.msg).toMatch(/Armed in sandbox, but the engine now runs in live/);
    expect(armed({}, "live").mode).toBe("live");
  });

  it("turns into a manual position request with its plan, and keeps the list bounded", () => {
    const entry = armed({ exp: NOW + 5 * HOUR, notes: "retest", vp: true });
    expect(pendingEntry.toRequest(entry)).toMatchObject({
      accountSlug: "main",
      direction: "SHORT",
      exitOnNextVPoint: true,
      leverage: 4,
      marginUsdt: 20,
      notes: "pending entry at 70 · retest",
      plan: { exp: NOW + 5 * HOUR, sl: 71, tp: 68 },
      symbol: "SOL",
    });
    expect(pendingEntry.toRequest(armed({ tpRetracePct: 1 })).plan).toEqual({ exp: undefined, sl: 71, tp: 68, tpRetracePct: 1 });
    expect(armed()).not.toHaveProperty("tpRetracePct");
    // BOTH:PLAN_COIN_EXIT — coin rules ride along; the engine stamps them when the entry opens.
    const coins = [{ k: "vnew" as const, s: "BTC", side: "B" as const }];
    expect(pendingEntry.toRequest(armed({ coins })).plan?.coins).toEqual(coins);
    expect(armed()).not.toHaveProperty("coins");
    expect(pendingEntry.invalidReason(input({ coins }), NOW, ["BTC", "SOL"])).toBeUndefined();
    expect(pendingEntry.invalidReason(input({ coins }), NOW, ["SOL"])).toMatch(/BTC is not tracked by the engine/);
    // An entry without TP/SL stores none.
    expect(armed({ sl: undefined, tp: undefined })).not.toHaveProperty("tp");

    const ended = Array.from({ length: 40 }, (_, index) => ({ ...armed(), doneAt: NOW + index, id: `e${index}`, status: "expired" as const }));
    const kept = pendingEntry.prune([...ended, entry]);
    expect(kept.filter((item) => item.status === "waiting")).toHaveLength(1);
    expect(kept.filter((item) => item.status === "expired")).toHaveLength(30);
    // The newest ended ones are the ones kept.
    expect(kept.some((item) => item.id === "e39")).toBe(true);
    expect(kept.some((item) => item.id === "e0")).toBe(false);
  });
});
