import type {
    BacktestLeaderboardEntry,
    LeaderboardProfile,
} from "@/lib/dev/backtestPrecision/leaderboards";
import {
    PROFILE_METRICS,
    PROFILE_WEIGHT_MAX,
    scoreEntries,
} from "@/lib/dev/backtestPrecision/leaderboards/leaves";
import type { BacktestConfig } from "../types";

export interface WeightRow {
    id: string;
    weight: string;
}

/** A profile as it is being edited; `from` is its saved name, null when new. */
export interface ProfileDraft {
    desc: string;
    from: string | null;
    name: string;
    rows: WeightRow[];
}

export interface PreviewRow {
    id: string;
    label: string;
    /** Places gained (+) or lost (−) against the saved weights; null without them. */
    move: number | null;
    score: number;
}

/** Editable draft of a saved profile, or an empty one for a new profile. */
export function draftOf(profile?: LeaderboardProfile): ProfileDraft {
    if (!profile) {
        return {
            desc: "",
            from: null,
            name: "",
            rows: [{ id: PROFILE_METRICS[0].id, weight: "1" }],
        };
    }
    return {
        desc: profile.desc ?? "",
        from: profile.name,
        name: profile.name,
        rows: Object.entries(profile.weights).map(([id, weight]) => ({
            id,
            weight: String(weight),
        })),
    };
}

/** True when a row's weight is a number the server accepts. */
export function isValidWeight(row: WeightRow): boolean {
    const weight = Number(row.weight);
    return (
        row.weight.trim() !== "" &&
        Number.isFinite(weight) &&
        Math.abs(weight) <= PROFILE_WEIGHT_MAX
    );
}

/** Valid weights keyed by metric id. */
export function weightsOf(rows: WeightRow[]): Record<string, number> {
    const weights: Record<string, number> = {};
    for (const row of rows) {
        if (row.id && isValidWeight(row)) weights[row.id] = Number(row.weight);
    }
    return weights;
}

/**
 * Each row's signed share of the total absolute weight, in percent — what
 * the score really uses. Null for an invalid row or a zero total.
 */
export function sharesOf(rows: WeightRow[]): (number | null)[] {
    const total = rows.reduce(
        (sum, row) =>
            isValidWeight(row) ? sum + Math.abs(Number(row.weight)) : sum,
        0,
    );
    return rows.map((row) =>
        isValidWeight(row) && total > 0
            ? (Number(row.weight) / total) * 100
            : null,
    );
}

/** True when two drafts differ in name, description or weights. */
export function isDirty(draft: ProfileDraft, saved: ProfileDraft): boolean {
    const key = (value: ProfileDraft) =>
        JSON.stringify([
            value.name.trim(),
            value.desc.trim(),
            value.rows.length,
            Object.entries(weightsOf(value.rows)).sort(([a], [b]) =>
                a.localeCompare(b),
            ),
        ]);
    return key(draft) !== key(saved);
}

/** First metric no row uses yet; undefined when every metric is taken. */
export function nextUnusedMetric(rows: WeightRow[]): string | undefined {
    return PROFILE_METRICS.find(
        (metric) => !rows.some((row) => row.id === metric.id),
    )?.id;
}

function labelOf(entry: BacktestLeaderboardEntry): string {
    const config = entry.backtestConfig as BacktestConfig | undefined;
    return entry.label ?? config?.name ?? config?.range ?? entry.id;
}

/** Entries ranked best-first under the weights. */
function rank(
    entries: BacktestLeaderboardEntry[],
    weights: Record<string, number>,
) {
    const scores = scoreEntries(entries, weights);
    return entries
        .map((entry) => ({
            id: entry.id,
            label: labelOf(entry),
            score: scores.get(entry.id)?.score ?? 0,
        }))
        .sort((a, b) => b.score - a.score);
}

/**
 * The top entries under the draft weights, each with its rank movement
 * against the saved weights when the profile has any.
 */
export function rankPreview(
    entries: BacktestLeaderboardEntry[],
    weights: Record<string, number>,
    savedWeights?: Record<string, number>,
    limit = 5,
): PreviewRow[] {
    if (entries.length === 0 || Object.keys(weights).length === 0) return [];
    const before = savedWeights
        ? rank(entries, savedWeights).map((row) => row.id)
        : null;
    return rank(entries, weights)
        .slice(0, limit)
        .map((row, index) => ({
            ...row,
            move: before ? before.indexOf(row.id) - index : null,
        }));
}

/** The line to give an agent so it tunes toward this profile. */
export function agentReference(name: string): string {
    return `target: leaderboard profile "${name}"`;
}
