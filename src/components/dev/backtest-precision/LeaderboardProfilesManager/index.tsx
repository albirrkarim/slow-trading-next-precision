"use client";

import TuneIcon from "@mui/icons-material/Tune";
import { Box, IconButton, Tooltip } from "@mui/material";
import { useRef, useState } from "react";

import DialogBlur from "@/components/ui/DialogBlur";
import type {
    BacktestLeaderboardEntry,
    LeaderboardProfile,
} from "@/lib/dev/backtestPrecision/leaderboards";
import ProfileEditor from "./ProfileEditor";

/**
 * Profile CRUD dialog — each profile is a name, an optional description and
 * weighted metric leaf ids used to score and sort the leaderboard table and
 * the MCP listing.
 */
export default function LeaderboardProfilesManager({
    activeProfileName,
    entries,
    onChanged,
    onSelectProfile,
    profiles,
}: {
    activeProfileName: string;
    entries: BacktestLeaderboardEntry[];
    onChanged: () => void;
    onSelectProfile: (name: string) => void;
    profiles: LeaderboardProfile[];
}) {
    const [open, setOpen] = useState(false);
    const dirtyRef = useRef(false);

    /** Closes the dialog, asking first when edits would be lost. */
    const close = () => {
        if (dirtyRef.current && !window.confirm("Discard unsaved changes?")) {
            return;
        }
        dirtyRef.current = false;
        setOpen(false);
    };

    return (
        <>
            <Tooltip title="Manage weighted-metric profiles">
                <IconButton
                    aria-label="Manage leaderboard profiles"
                    onClick={() => setOpen(true)}
                    size="small"
                >
                    <TuneIcon fontSize="small" />
                </IconButton>
            </Tooltip>
            <DialogBlur
                maxWidth="md"
                onClose={close}
                open={open}
                title="Leaderboard Profiles"
            >
                {open && (
                    <Box
                        sx={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 2,
                            p: 1,
                        }}
                    >
                        <ProfileEditor
                        activeProfileName={activeProfileName}
                        dirtyRef={dirtyRef}
                        entries={entries}
                        onChanged={onChanged}
                        onClose={close}
                        onSelectProfile={onSelectProfile}
                        profiles={profiles}
                        />
                    </Box>
                )}
            </DialogBlur>
        </>
    );
}
