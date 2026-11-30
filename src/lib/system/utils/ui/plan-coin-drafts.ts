/**
 * The "Close on a coin" rows of the /live entry and edit forms as text
 * inputs, and their conversion to and from a plan's coin rules. Pure; no I/O.
 */
import planExit from "@/lib/system/trading/plan-exit";
import type { PlanCoinRule } from "@/lib/system/trading/types";

/** One row as typed; numbers stay text until the plan is sent. */
export interface PlanCoinDraft {
  /** Row key for the form only. */
  id: string;
  s: string;
  k: PlanCoinRule["k"];
  /** `vmove`: largest rise and drop, percent; blank = not checked. */
  up: string;
  down: string;
  /** `vnew`: "" for a top or a bottom alike. */
  side: "" | "T" | "B";
  /** `vnew`: absolute level at least; blank = any. */
  min: string;
}

function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** A positive number from a form field, else undefined. */
function positive(text: string): number | undefined {
  const value = Number(text);
  return text.trim() && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** A new row on `symbol`: "moved from its latest point", waiting for its numbers. */
function blank(symbol: string): PlanCoinDraft {
  return { down: "", id: newId(), k: "vmove", min: "", s: symbol, side: "", up: "" };
}

/** A plan's saved rules as form rows. */
function fromRules(rules: PlanCoinRule[] | undefined): PlanCoinDraft[] {
  return (rules ?? []).map((rule) => ({
    ...blank(rule.s),
    k: rule.k,
    ...(rule.k === "vmove"
      ? { down: rule.down === undefined ? "" : String(rule.down), up: rule.up === undefined ? "" : String(rule.up) }
      : { min: rule.min === undefined ? "" : String(rule.min), side: rule.side ?? "" }),
  }));
}

/** A "moved" row needs a rise or a drop; without one it could never hold. */
function incomplete(draft: PlanCoinDraft): boolean {
  return draft.k === "vmove" && positive(draft.up) === undefined && positive(draft.down) === undefined;
}

/**
 * The rows as plan rules, without the engine's `after` marker; rows that
 * cannot hold are left out. Always a list, so an empty one removes the rules.
 */
function toRules(drafts: PlanCoinDraft[]): PlanCoinRule[] {
  return (
    planExit.coins.normalize(
      drafts.map((draft) =>
        draft.k === "vmove"
          ? { down: positive(draft.down), k: "vmove", s: draft.s, up: positive(draft.up) }
          : { k: "vnew", min: positive(draft.min), s: draft.s, side: draft.side || undefined },
      ),
    ) ?? []
  );
}

/** Whether two rule lists say the same thing, ignoring the `after` markers. */
function same(left: PlanCoinRule[] | undefined, right: PlanCoinRule[] | undefined): boolean {
  const keys = (rules: PlanCoinRule[] | undefined) => (rules ?? []).map(planExit.coins.key).join("\n");
  return keys(left) === keys(right);
}

/**
 * The coins the engine tracks, for the row's coin picker: its configured
 * list, BTC (always tracked) and every coin with an open position.
 */
function tracked(state: { config: { symbols?: string[] }; openPositions?: { symbol: string }[] }): string[] {
  const coins = new Set(["BTC", ...(state.config.symbols ?? []), ...(state.openPositions ?? []).map((item) => item.symbol)]);
  return [...coins].map((coin) => coin.toUpperCase().replace(/_?USDT$/, "")).filter(Boolean).sort();
}

const planCoinDrafts = { blank, fromRules, incomplete, same, toRules, tracked } as const;

export default planCoinDrafts;
