"use client";

import AddIcon from "@mui/icons-material/Add";
import { Box, Button, Chip, Tooltip } from "@mui/material";

import type { LeaderboardProfile } from "@/lib/dev/backtestPrecision/leaderboards";

export default function ProfilePicker({
    onNew,
    onSelect,
    profiles,
    selected,
}: {
    onNew: () => void;
    onSelect: (profile: LeaderboardProfile) => void;
    profiles: LeaderboardProfile[];
    selected: string | null;
}) {
    return (
        <Box
            sx={{
                alignItems: "center",
                display: "flex",
                flexWrap: "wrap",
                gap: 1,
            }}
        >
            {profiles.map((profile) => {
                const active = profile.name === selected;
                return (
                    <Tooltip key={profile.name} title={profile.desc ?? ""}>
                        <Chip
                            color={active ? "primary" : "default"}
                            label={profile.name}
                            onClick={() => onSelect(profile)}
                            sx={{ fontWeight: 600 }}
                            variant={active ? "filled" : "outlined"}
                        />
                    </Tooltip>
                );
            })}
            <Button
                onClick={onNew}
                size="small"
                startIcon={<AddIcon />}
                sx={{ textTransform: "none" }}
            >
                New profile
            </Button>
        </Box>
    );
}
