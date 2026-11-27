import type { RuntimeHistoryPosition } from "../trading/types";

// PROD:MCP_TREASURY

/** Most positions listed in one summary; totals always cover all of them. */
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

/** Open positions of one account, or of every included account, in one mode. */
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

function roundUsdt(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(6));
}

/** Sums count, margin and unrealized net P&L over open positions and lists them. */
function summarize(
  positions: readonly RuntimeHistoryPosition[],
): RuntimeMcpOpenPositionsSummary {
  let marginUsdt = 0;
  let unrealizedUsdt = 0;
  let updatedAt = 0;
  const listed = positions.map((position): RuntimeMcpOpenPosition => {
    const margin = Number(position.exposure?.marginUsdt) || 0;
    const unrealized = Number(position.pnl?.netUsdt) || 0;
    const pct = Number(position.pnl?.netPct);
    marginUsdt += margin;
    unrealizedUsdt += unrealized;
    updatedAt = Math.max(
      updatedAt,
      Number(position.lastMonitoringStage?.lastUpdated) || 0,
    );
    return {
      account: position.account,
      direction: position.direction === "SHORT" ? "SHORT" : "LONG",
      marginUsdt: roundUsdt(margin),
      pct: Number.isFinite(pct) ? Number(pct.toFixed(4)) : null,
      symbol: String(position.symbol ?? "").toUpperCase(),
      unrealizedUsdt: roundUsdt(unrealized),
    };
  });

  return {
    count: positions.length,
    marginUsdt: roundUsdt(marginUsdt),
    positions: listed
      .sort((left, right) => left.unrealizedUsdt - right.unrealizedUsdt)
      .slice(0, MAX_LISTED_POSITIONS),
    unrealizedUsdt: roundUsdt(unrealizedUsdt),
    updatedAt: updatedAt > 0 ? new Date(updatedAt).toISOString() : null,
  };
}

const runtimeMcpOpenPositions = { summarize } as const;

export default runtimeMcpOpenPositions;
