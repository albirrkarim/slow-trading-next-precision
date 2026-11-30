/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import axios from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { endpoints } from "@/components/endpoints";
import { usePositionPlans } from "@/components/live/manual/usePositionPlans";
import type { RuntimeDashboardState } from "@/lib/system/dashboard";
import type { RuntimeHistoryPosition } from "@/lib/system/trading/types";
import tradePlan from "@/lib/system/utils/ui/trade-plan";

// PROD:MANUAL_POSITION_PLAN_EDIT

vi.mock("axios", () => ({
  default: { isAxiosError: (error: unknown) => Boolean((error as { response?: unknown })?.response), post: vi.fn() },
}));
const post = vi.mocked(axios.post);

const NOW = Date.UTC(2026, 10, 29, 12, 0);
const HOUR = 3_600_000;

function position(plan?: RuntimeHistoryPosition["strategy"]["plan"]): RuntimeHistoryPosition {
  return {
    account: "1",
    direction: "SHORT",
    exposure: { averageEntryPrice: 70, leverage: 4, marginUsdt: 9.96, notionalUsdt: 40, quantity: 0.5 },
    fees: { entryUsdt: 0.02 },
    opened: { price: 70, t: NOW - 2 * HOUR },
    pnl: { netPct: -0.84, netUsdt: -0.34 },
    strategy: { averaging: { steps: [] }, ...(plan ? { plan } : {}) },
    symbol: "SOL",
  } as unknown as RuntimeHistoryPosition;
}

const state = { accounts: [{ name: "Main", slug: "1" }] } as unknown as RuntimeDashboardState;

function setup(open: RuntimeHistoryPosition, mark = 69.5) {
  const onChanged = vi.fn(async () => undefined);
  const onSelect = vi.fn();
  const hook = renderHook(() =>
    usePositionPlans({ decimals: 2, mark, now: NOW, onChanged, onSelect, positions: [open], state }),
  );
  return { hook, onChanged, onSelect };
}

describe("position drawings on /live", () => {
  beforeEach(() => post.mockReset());

  it("draws every open position with its size, PnL and the three buttons", () => {
    const { hook } = setup(position({ exp: NOW + 4 * HOUR, sl: 71, tp: 68.5 }));
    const [plan] = hook.result.current.plans;
    expect(plan).toMatchObject({
      actions: ["info", "drag", "edit", "close"],
      end: NOW + 4 * HOUR,
      entry: 70,
      id: `position:1:SHORT:${NOW - 2 * HOUR}`,
      info: "SHORT 70.00 · Main · $9.96 × 4 · −$0.34 (−0.84%) · ⏱ 4h left",
      locked: true,
      sl: 71,
      tp: [68.5],
    });

    // TP and SL say what closing there nets: the move on the quantity, less the entry and exit fees.
    expect(plan.size).toEqual({ entry: 70, entryFeeUsdt: 0.02, feeRate: 0.0005, quantity: 0.5 });
    expect(tradePlan.resultUsdt(plan, 68.5)).toBeCloseTo(0.75 - 0.02 - 68.5 * 0.5 * 0.0005);
    expect(tradePlan.resultUsdt(plan, 71)).toBeCloseTo(-0.5 - 0.02 - 71 * 0.5 * 0.0005);
    // A plain drawing has no size, so no money figure.
    expect(tradePlan.resultUsdt({ side: "SHORT" }, 68.5)).toBeUndefined();

    // A position without a plan is still drawn, as its entry line, so it can be acted on.
    const bare = setup(position()).hook.result.current.plans[0];
    expect(bare).toMatchObject({ locked: true, noEnd: true, noSl: true, tp: [] });
    expect(bare.end).toBe(NOW);
    // Elsewhere a position is drawn only when its plan has both a TP and an SL.
    expect(tradePlan.fromPosition(position(), NOW)).toBeUndefined();
  });

  it("edits the plan by dragging and saves TP, SL and timeout through the engine", async () => {
    post.mockResolvedValue({ data: { plan: {} } });
    const { hook, onChanged, onSelect } = setup(position({ exp: NOW + 4 * HOUR, sl: 71, tp: 68.5 }));
    const id = hook.result.current.plans[0].id;

    act(() => void hook.result.current.act(hook.result.current.plans[0], "drag"));
    const draft = hook.result.current.plans[0];
    // The draft can be dragged, but its entry, start and the box as a whole stay put.
    expect(draft).toMatchObject({ anchored: true, id, locked: false, tag: "EDITING" });
    expect(draft.actions).toBeUndefined();
    expect(onSelect).toHaveBeenLastCalledWith(id);

    act(() => hook.result.current.drag([{ ...draft, end: NOW + 6 * HOUR, sl: 70.8, tp: [68] }]));
    expect(hook.result.current.active?.invalid).toBeUndefined();
    await act(() => hook.result.current.save());
    expect(post).toHaveBeenCalledWith(endpoints.system.manual.plan, {
      account: "1",
      direction: "SHORT",
      plan: { exp: NOW + 6 * HOUR, sl: 70.8, tp: 68, tpRetracePrice: null },
      symbol: "SOL",
    });
    expect(onChanged).toHaveBeenCalled();
    expect(hook.result.current.active).toBeUndefined();
    expect(hook.result.current.plans[0].locked).toBe(true);
  });

  it("adds a TP retrace line halfway to TP, keeps it armed only while it has not moved, and saves it", async () => {
    // BOTH:PLAN_TP_RETRACE
    post.mockResolvedValue({ data: { plan: {} } });
    const { hook } = setup(position({ sl: 71, tp: 68, tpRetraceArmedAt: NOW - HOUR, tpRetracePrice: 69 }));
    // Drawn from the position, armed.
    expect(hook.result.current.plans[0]).toMatchObject({ retrace: 69, retraceArmed: true });
    act(() => void hook.result.current.act(hook.result.current.plans[0], "drag"));
    const draft = hook.result.current.plans[0];
    // Moving the line makes it wait to be passed again.
    act(() => hook.result.current.drag([{ ...draft, retrace: 69.3 }]));
    expect(hook.result.current.plans[0]).toMatchObject({ retrace: 69.3, retraceArmed: false });
    // Removing it, then adding it back, puts it halfway from the entry to TP.
    act(() => hook.result.current.change(({ retrace: _r, retraceArmed: _a, ...plan }) => plan));
    act(() => hook.result.current.add("retrace"));
    const added = hook.result.current.plans[0];
    expect(added.retrace).toBeCloseTo((added.entry + 68) / 2, 6);
    await act(() => hook.result.current.save());
    expect(post.mock.calls.at(-1)?.[1]).toMatchObject({ plan: { tp: 68, tpRetracePrice: added.retrace } });
  });

  it("removes a level, adds a missing one from the current price, and blocks a plan that would close at once", async () => {
    post.mockResolvedValue({ data: { plan: {} } });
    const { hook } = setup(position({ sl: 71, tp: 68.5 }));
    act(() => void hook.result.current.act(hook.result.current.plans[0], "drag"));

    // A short's take profit above the price would close it on the next pass.
    act(() => hook.result.current.change((plan) => ({ ...plan, tp: [69.8] })));
    expect(hook.result.current.active?.invalid).toBe("Take profit 69.8 must be below the current price 69.5.");

    act(() => hook.result.current.change((plan) => ({ ...plan, noSl: true, tp: [] })));
    act(() => hook.result.current.add("tp"));
    const draft = hook.result.current.plans[0];
    expect(draft.tp[0]).toBeCloseTo(69.5 * 0.99);
    expect(hook.result.current.active?.invalid).toBeUndefined();

    await act(() => hook.result.current.save());
    // Removed levels are sent as null: the engine drops them from the plan.
    expect(post.mock.calls[0][1]).toMatchObject({ plan: { exp: null, sl: null, tp: draft.tp[0] } });
  });

  it("closes the position only after the question, and keeps the reason when the engine refuses", async () => {
    const { hook, onChanged } = setup(position({ sl: 71, tp: 68.5 }));
    act(() => void hook.result.current.act(hook.result.current.plans[0], "close"));
    expect(hook.result.current.active?.mode.kind).toBe("close");
    expect(post).not.toHaveBeenCalled();

    post.mockRejectedValueOnce({ response: { data: { error: "No open position found for SOL in sandbox mode" } } });
    await act(() => hook.result.current.close());
    expect(hook.result.current.error).toBe("No open position found for SOL in sandbox mode");
    expect(hook.result.current.active?.mode.kind).toBe("close");

    post.mockResolvedValueOnce({ data: {} });
    await act(() => hook.result.current.close());
    expect(post).toHaveBeenLastCalledWith(endpoints.system.manual.exit, { account: "1", direction: "SHORT", symbol: "SOL" });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(hook.result.current.active).toBeUndefined();

    // The pencil opens the edit form; saving rules alone sends the config and the volatility-point switch.
    act(() => void hook.result.current.act(hook.result.current.plans[0], "edit"));
    expect(hook.result.current.active?.mode.kind).toBe("rules");
    expect(hook.result.current.plans[0].locked).toBe(true);
    post.mockReset();
    post.mockResolvedValue({ data: {} });
    const trading = { enableWatchLogic: true, notes: "", stopLossUSDT: 5, takeProfitPercent: 0 };
    await act(() => hook.result.current.saveEdit({ rules: { exitOnNextVPoint: true, trading } }));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenLastCalledWith(endpoints.system.manual.rules, {
      account: "1",
      direction: "SHORT",
      exitOnNextVPoint: true,
      symbol: "SOL",
      trading,
    });
    expect(hook.result.current.active).toBeUndefined();

    // A changed plan is saved first, whole; a level left out is sent as null.
    const target = { account: "1", direction: "SHORT", symbol: "SOL" };
    act(() => void hook.result.current.act(hook.result.current.plans[0], "edit"));
    post.mockClear();
    await act(() => hook.result.current.saveEdit({ plan: { tp: 68, tpRetracePrice: 69 }, rules: { exitOnNextVPoint: false, trading } }));
    expect(post.mock.calls).toEqual([
      [endpoints.system.manual.plan, { ...target, plan: { exp: null, sl: null, tp: 68, tpRetracePrice: 69 } }],
      [endpoints.system.manual.rules, { ...target, exitOnNextVPoint: false, trading }],
    ]);

    // Coin rules are sent only when the edit gives a list; an empty one removes them.
    act(() => void hook.result.current.act(hook.result.current.plans[0], "edit"));
    post.mockClear();
    await act(() => hook.result.current.saveEdit({ plan: { coins: [], tp: 68 } }));
    expect(post.mock.calls).toEqual([
      [endpoints.system.manual.plan, { ...target, plan: { coins: [], exp: null, sl: null, tp: 68, tpRetracePrice: null } }],
    ]);

    // A refused plan keeps the form open with the reason, and the rules are not sent.
    act(() => void hook.result.current.act(hook.result.current.plans[0], "edit"));
    post.mockReset();
    post.mockRejectedValueOnce({ response: { data: { error: "Take profit 71 must be below the current price 69.5." } } });
    await act(() => hook.result.current.saveEdit({ plan: { tp: 71 }, rules: { exitOnNextVPoint: false, trading } }));
    expect(post).toHaveBeenCalledTimes(1);
    expect(hook.result.current.error).toBe("Take profit 71 must be below the current price 69.5.");
    expect(hook.result.current.active?.mode.kind).toBe("rules");
    act(() => hook.result.current.cancel());

    // A click on a drawing that is not a position is left to the caller.
    expect(hook.result.current.act({ ...hook.result.current.plans[0], id: "pending:x" }, "close")).toBe(false);
  });
});
