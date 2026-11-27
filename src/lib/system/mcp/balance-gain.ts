import type { RuntimeBalanceSnapshot } from "../storage/balance-snapshots";

// PROD:MCP_BALANCE_GAIN

/** Balance change of one account, or of all included accounts, over a UTC date range. */
export interface RuntimeMcpBalanceGain {
  /** Requested inclusive UTC range, YYYY-MM-DD. */
  start: string;
  end: string;
  /** UTC day of the baseline balance: the last snapshot before `start`, else the first one inside the range. */
  startDay: string;
  startTotal: number;
  /** UTC day of the closing balance. */
  endDay: string;
  endTotal: number;
  /** `current_balance` when the range reaches today, else the last daily snapshot in the range. */
  endSource: "current_balance" | "snapshot";
  /** endTotal − startTotal. Deposits and withdrawals are not separated from trading results. */
  usdt: number;
  /** usdt / startTotal × 100; null when the baseline is zero. */
  pct: number | null;
}

function roundUsdt(value: number): number {
  return Number(value.toFixed(6));
}

function roundPct(value: number): number {
  return Number(value.toFixed(4));
}

/** Validates an inclusive UTC date range given as two YYYY-MM-DD strings. */
function resolveRange(start: unknown, end: unknown): { start: string; end: string } {
  for (const [name, value] of [["gainStart", start], ["gainEnd", end]] as const) {
    const valid =
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
    if (!valid) throw new Error(`${name} must be a valid UTC date in YYYY-MM-DD format.`);
  }
  if ((start as string) > (end as string)) {
    throw new Error("gainStart must be on or before gainEnd.");
  }
  return { end: end as string, start: start as string };
}

/**
 * Balance gain of one account over `[start, end]` from its day-ordered
 * snapshots. The baseline is the last snapshot before `start` (the balance
 * the period opened with), or the first snapshot inside the range for an
 * account that began during it. The closing balance is `currentTotal` when
 * the range reaches `today`, else the last snapshot on or before `end`.
 * Null when the account has no baseline or nothing after it to compare.
 */
function compute(params: {
  snapshots: readonly RuntimeBalanceSnapshot[];
  start: string;
  end: string;
  /** Today's UTC day, YYYY-MM-DD. */
  today: string;
  /** The account's balance right now, in the same measure as the snapshots. */
  currentTotal?: number;
}): RuntimeMcpBalanceGain | null {
  const { snapshots, start, end, today, currentTotal } = params;
  const before = snapshots.filter((snapshot) => snapshot.day < start).at(-1);
  const inside = snapshots.filter(
    (snapshot) => snapshot.day >= start && snapshot.day <= end,
  );
  const baseline = before ?? inside[0];
  if (!baseline) return null;

  const reachesToday =
    end >= today && typeof currentTotal === "number" && Number.isFinite(currentTotal);
  const closing = reachesToday
    ? { day: today, total: currentTotal as number }
    : inside.at(-1);
  if (!closing || closing.day < baseline.day) return null;
  // A lone first snapshot inside the range has nothing to be compared with.
  if (!reachesToday && closing === baseline) return null;

  const usdt = closing.total - baseline.total;
  return {
    end,
    endDay: closing.day,
    endSource: reachesToday ? "current_balance" : "snapshot",
    endTotal: roundUsdt(closing.total),
    pct: baseline.total > 0 ? roundPct((usdt / baseline.total) * 100) : null,
    start,
    startDay: baseline.day,
    startTotal: roundUsdt(baseline.total),
    usdt: roundUsdt(usdt),
  };
}

/**
 * Sums account gains into the instance gain. Accounts without a gain are
 * left out of both sides, so an account that joins mid-range never reads as
 * profit. Null when no account has a gain.
 */
function combine(
  gains: readonly (RuntimeMcpBalanceGain | null | undefined)[],
): RuntimeMcpBalanceGain | null {
  const known = gains.filter((gain): gain is RuntimeMcpBalanceGain => Boolean(gain));
  if (known.length === 0) return null;

  const startTotal = known.reduce((sum, gain) => sum + gain.startTotal, 0);
  const endTotal = known.reduce((sum, gain) => sum + gain.endTotal, 0);
  const usdt = endTotal - startTotal;
  return {
    end: known[0].end,
    endDay: known.map((gain) => gain.endDay).sort().at(-1) as string,
    endSource: known.every((gain) => gain.endSource === "current_balance")
      ? "current_balance"
      : "snapshot",
    endTotal: roundUsdt(endTotal),
    pct: startTotal > 0 ? roundPct((usdt / startTotal) * 100) : null,
    start: known[0].start,
    // The oldest baseline: the combined figure reaches back at least that far.
    startDay: known.map((gain) => gain.startDay).sort()[0],
    startTotal: roundUsdt(startTotal),
    usdt: roundUsdt(usdt),
  };
}

const runtimeMcpBalanceGain = { combine, compute, resolveRange } as const;

export default runtimeMcpBalanceGain;
