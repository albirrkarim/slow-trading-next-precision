"use client";

import {
    Box,
    Button,
    MenuItem,
    Select,
    Typography,
} from "@mui/material";

import type {
    BacktestLeaderboardEntry,
    LeaderboardProfile,
} from "@/lib/dev/backtestPrecision/leaderboards";
import ConfigHashChip, { CONFIG_HASH_HELP } from "@/components/ui/ConfigHashChip";
import LeaderboardProfilesManager from "../LeaderboardProfilesManager";

import type { HeaderGroup } from "./columns";
import { ColumnVisibilityButton } from "./ColumnVisibilityButton";

export function LeaderboardToolbar(props: {
    activeProfileName: string;
    entries: BacktestLeaderboardEntry[];
    headerGroups: HeaderGroup[];
    hiddenColumns: ReadonlySet<string>;
    loading: boolean;
    onHiddenColumnsChange: (next: Set<string>) => void;
    onProfilesChanged: () => void;
    onRefresh: () => void;
    onSelectProfile: (name: string) => void;
    /** PROD:CONFIG_HASH — hash of the settings this instance runs now. */
    productionHash?: string;
    /** How many saved runs have that hash. */
    productionMatches: number;
    profiles: LeaderboardProfile[];
}) {
    const {
        activeProfileName,
        entries,
        headerGroups,
        hiddenColumns,
        loading,
        onHiddenColumnsChange,
        onProfilesChanged,
        onRefresh,
        onSelectProfile,
        productionHash,
        productionMatches,
        profiles,
    } = props;

    return (
        <Box
            sx={{
                alignItems: "center",
                display: "flex",
                justifyContent: "space-between",
                px: 1,
            }}
        >
            <Box sx={{ alignItems: "center", display: "flex", gap: 1 }}>
                <Typography color="text.secondary" variant="caption">
                    Stored in storage/leaderboards/results/[hash].json · Copy config
                    pastes into Settings → Backup → Restore Config.
                </Typography>
                <Select
                    aria-label="Leaderboard profile"
                    displayEmpty
                    onChange={(event) => {
                        onSelectProfile(event.target.value);
                    }}
                    size="small"
                    sx={{ fontSize: "0.75rem", minWidth: 130 }}
                    value={
                        profiles.some(
                            (candidate) => candidate.name === activeProfileName,
                        )
                            ? activeProfileName
                            : ""
                    }
                >
                    <MenuItem value="">
                        <em>No profile</em>
                    </MenuItem>
                    {profiles.map((candidate) => (
                        <MenuItem key={candidate.name} value={candidate.name}>
                            {candidate.name}
                        </MenuItem>
                    ))}
                </Select>
                <LeaderboardProfilesManager
                    entries={entries}
                    onChanged={onProfilesChanged}
                    profiles={profiles}
                />
                {productionHash && (
                    <Box sx={{ alignItems: "center", display: "flex", gap: 0.75 }}>
                        <Typography color="text.secondary" variant="caption">
                            Production runs
                        </Typography>
                        <ConfigHashChip
                            hash={productionHash}
                            match={productionMatches > 0}
                            tooltip={`${CONFIG_HASH_HELP}\n\nThis is the hash of the settings this instance has saved now. Rows with the same hash are marked "in production".`}
                        />
                        <Typography
                            color={
                                productionMatches > 0
                                    ? "success.main"
                                    : "warning.main"
                            }
                            variant="caption"
                        >
                            {productionMatches > 0
                                ? `${productionMatches} saved run${productionMatches === 1 ? "" : "s"} match`
                                : "no saved run matches — production has changed since its backtest"}
                        </Typography>
                    </Box>
                )}
            </Box>
            <Box sx={{ alignItems: "center", display: "flex", gap: 0.5 }}>
                <ColumnVisibilityButton
                    headerGroups={headerGroups}
                    hiddenColumns={hiddenColumns}
                    onHiddenColumnsChange={onHiddenColumnsChange}
                />
                <Button disabled={loading} onClick={onRefresh} size="small">
                    {loading ? "Refreshing..." : "Refresh"}
                </Button>
            </Box>
        </Box>
    );
}
