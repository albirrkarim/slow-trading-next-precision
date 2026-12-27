"use client";

import { Box, Button, Typography } from "@mui/material";

import ConfigHashChip, { CONFIG_HASH_HELP } from "@/components/ui/ConfigHashChip";

import type { ProductionConfigHash } from "./ConfigHashCell";

/** The saved run production was copied from, as the toolbar names it. */
export interface ProductionSourceRun {
    /** Same config hash as production now: its settings have not changed since. */
    current: boolean;
    id: string;
    /** Label and range, e.g. `production v1 · 1year`; absent when the run is no longer saved. */
    name?: string;
}

/** Scrolls the leaderboard to one saved run's row. */
function showRow(id: string): void {
    document
        .querySelector(`tr[data-entry-id="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
}

/**
 * PROD:CONFIG_HASH, PROD:CONFIG_BACKTEST — what this instance runs now: its
 * config hash, the saved run it was copied from, and whether the settings
 * have changed since that run.
 */
export function ProductionConfigStatus({
    matches,
    production,
    source,
}: {
    /** How many saved runs have production's config hash. */
    matches: number;
    production: ProductionConfigHash | undefined;
    source: ProductionSourceRun | undefined;
}) {
    if (!production?.hash) return null;
    const ok = source ? source.current : matches > 0;
    const text = !source
        ? matches > 0
            ? `${matches} saved run${matches === 1 ? "" : "s"} match`
            : "no saved run matches — production has changed since its backtest"
        : !source.name
          ? `copied from run ${source.id}, which is no longer saved here`
          : source.current
            ? `copied from “${source.name}”`
            : `copied from “${source.name}” — settings changed since`;
    return (
        <Box sx={{ alignItems: "center", display: "flex", gap: 0.75 }}>
            <Typography color="text.secondary" sx={{ whiteSpace: "nowrap" }} variant="caption">
                Production runs
            </Typography>
            <ConfigHashChip
                hash={production.hash}
                match={ok}
                tooltip={`${CONFIG_HASH_HELP}\n\nThis is the hash of the settings this instance has saved now.`}
            />
            <Typography color={ok ? "success.main" : "warning.main"} variant="caption">
                {text}
            </Typography>
            {source?.name && (
                <Button onClick={() => showRow(source.id)} size="small" sx={{ minWidth: 0 }}>
                    Show
                </Button>
            )}
        </Box>
    );
}
