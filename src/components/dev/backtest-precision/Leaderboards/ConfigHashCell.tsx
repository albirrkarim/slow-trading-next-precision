"use client";

import { Box, Typography } from "@mui/material";
import { useMemo } from "react";

import ConfigHashChip from "@/components/ui/ConfigHashChip";
import configHash from "@/lib/system/utils/config-hash";

const SHOWN_DIFFERENCES = 8;

/** This instance's saved settings, as the leaderboards API returns them. */
export interface ProductionConfigHash {
    /** The hashed part of the settings (`configHash.identity`); no credentials. */
    config?: Record<string, unknown>;
    hash?: string;
    /** PROD:CONFIG_BACKTEST — id of the saved run production was copied from. */
    backtestId?: string;
}

/**
 * PROD:CONFIG_HASH — a saved run's config hash. Filled green with "in
 * production" when this instance runs the same settings; otherwise the
 * tooltip lists what production has changed since.
 */
export function ConfigHashCell({
    hash,
    production,
    settings,
}: {
    hash: string | undefined;
    production: ProductionConfigHash | undefined;
    settings: unknown;
}) {
    const match = Boolean(hash) && hash === production?.hash;
    const tooltip = useMemo(() => {
        if (!production?.hash) return undefined;
        if (match) return "Same trading settings as production.\nThis instance runs exactly these settings. Click to copy the hash.";
        const differences = configHash.diffIdentities(
            configHash.identity(settings),
            production.config,
        );
        const shown = differences
            .slice(0, SHOWN_DIFFERENCES)
            .map((difference) => `• ${configHash.describe(difference, 36)}`);
        const more = differences.length - shown.length;
        return [
            `Not the production config (${production.hash}).`,
            `${differences.length} setting${differences.length === 1 ? "" : "s"} differ (this run → production):`,
            ...shown,
            ...(more > 0 ? [`and ${more} more`] : []),
        ].join("\n");
    }, [match, production, settings]);

    if (!hash) return "-";
    return (
        <Box>
            <ConfigHashChip hash={hash} match={match} tooltip={tooltip} />
            {match && (
                <Typography
                    color="success.main"
                    component="div"
                    sx={{ whiteSpace: "nowrap" }}
                    variant="caption"
                >
                    {production?.backtestId ? "same settings" : "in production"}
                </Typography>
            )}
        </Box>
    );
}
