import type { BacktestLeaderboardEntry } from "@/lib/dev/backtestPrecision/leaderboards";
import { readLeaf } from "@/lib/dev/backtestPrecision/leaderboards/leaves";

import {
    HEADER_GROUPS,
    TEXT_FIELDS,
    formatCell,
    formatMinEquity,
} from "./Leaderboards";

/** Saved-At is a list-entry concept — the live result has nothing saved yet. */
export const METRIC_GROUPS = HEADER_GROUPS.filter((group) => group.id !== "t");

/** One score cell as displayed text; `label` is the run name shown in the Label cell. */
export function metricCellText(
    entry: BacktestLeaderboardEntry,
    leafId: string,
    label: string,
): string {
    if (leafId === "label") return label;
    if (leafId === "minEquity") return formatMinEquity(entry);
    const value = readLeaf(entry, leafId);
    return TEXT_FIELDS.get(leafId)?.(value) ?? formatCell(leafId, value);
}

/**
 * The score row as plain text, one metric per line: the run name first, then
 * "Group: value", with sub-columns on one line ("Portfolio DD: avg 1.07% · max 7.53%").
 */
export function metricsPlainText(
    entry: BacktestLeaderboardEntry,
    label: string,
): string {
    return METRIC_GROUPS.map((group) => {
        if (group.id === "label") return label;
        const value = group.children
            ? group.children
                  .map((child) => `${child.label} ${metricCellText(entry, child.id, label)}`)
                  .join(" · ")
            : metricCellText(entry, group.id, label);
        return `${group.label}: ${value}`;
    }).join("\n");
}
