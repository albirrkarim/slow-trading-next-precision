import { HEADER_GROUPS } from "@/components/dev/backtest-precision/Leaderboards/columns";
import { formatCell } from "@/components/dev/backtest-precision/Leaderboards/fields";
import type { BacktestLeaderboardEntry } from "@/lib/dev/backtestPrecision/leaderboards";
import { readLeaf } from "@/lib/dev/backtestPrecision/leaderboards/leaves";
import type { RuntimeConfigBacktest } from "@/lib/system/runtime";

export interface BacktestMetric {
  id: string;
  /** "Gain", or "Monthly Gain avg" for a grouped column. */
  label: string;
  /** The leaderboard column's own explanation. */
  tooltip?: string;
  /** Formatted exactly as the leaderboard cell. */
  value: string;
}

/** The metrics shown beside the run's name, in this order. */
const HEADLINE_IDS = [
  "leaderboard.gainPct",
  "leaderboard.cagrPct",
  "leaderboard.winRate",
  "leaderboard.avgMonthlyProfitPct",
];

/**
 * Every leaderboard metric of a config's backtest reference, with the
 * leaderboard's own labels, tooltips and number formats.
 */
function all(backtest: RuntimeConfigBacktest): BacktestMetric[] {
  const entry = backtest as unknown as BacktestLeaderboardEntry;
  return HEADER_GROUPS.flatMap((group) =>
    (group.children ?? [{ id: group.id, label: "", tooltip: undefined }]).map((leaf) => ({
      id: leaf.id,
      label: [group.label, leaf.label].filter(Boolean).join(" "),
      tooltip: leaf.tooltip ?? group.tooltip,
      value: formatCell(leaf.id, readLeaf(entry, leaf.id)),
    })),
  ).filter((metric) => metric.id.startsWith("leaderboard."));
}

export interface BacktestMetricGroup {
  /** The leaderboard column header, e.g. "Floating DD". */
  title: string;
  /** The header's own explanation. */
  tooltip?: string;
  /** The columns under it; `label` is empty when the header has one column. */
  metrics: BacktestMetric[];
}

/**
 * The same metrics under the leaderboard table's column headers, in its
 * column order: "Floating DD" holds avg pct, max pct, avg usd and max usd.
 */
function groups(backtest: RuntimeConfigBacktest): BacktestMetricGroup[] {
  const entry = backtest as unknown as BacktestLeaderboardEntry;
  return HEADER_GROUPS.map((group) => ({
    metrics: (group.children ?? [{ id: group.id, label: "", tooltip: undefined }])
      .filter((leaf) => leaf.id.startsWith("leaderboard."))
      .map((leaf) => ({
        id: leaf.id,
        label: leaf.label,
        tooltip: leaf.tooltip ?? group.tooltip,
        value: formatCell(leaf.id, readLeaf(entry, leaf.id)),
      })),
    title: group.label,
    tooltip: group.tooltip,
  })).filter((group) => group.metrics.length > 0);
}

/** The few metrics that summarize the run: gain, CAGR, win rate, average month. */
function headline(backtest: RuntimeConfigBacktest): BacktestMetric[] {
  const metrics = new Map(all(backtest).map((metric) => [metric.id, metric]));
  return HEADLINE_IDS.flatMap((id) => metrics.get(id) ?? []).filter((metric) => metric.value !== "-");
}

/** "production v1 · 1year": the run's label and range. */
function name(backtest: RuntimeConfigBacktest): string {
  const run = backtest.backtestConfig as { name?: unknown; range?: unknown };
  const label = backtest.label || (typeof run.name === "string" && run.name.trim()) || backtest.id;
  return [label, typeof run.range === "string" ? run.range : ""].filter(Boolean).join(" · ");
}

const backtestMetrics = { all, groups, headline, name } as const;

export default backtestMetrics;
