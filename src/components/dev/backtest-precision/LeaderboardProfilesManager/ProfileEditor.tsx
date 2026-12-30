"use client";

import {
    Box,
    Button,
    Chip,
    Divider,
    TextField,
    Typography,
} from "@mui/material";
import axios from "axios";
import { useEffect, useMemo, useState, type MutableRefObject } from "react";

import CopyToClipboardIconButton from "@/components/ui/CopyToClipboardIconButton";
import type {
    BacktestLeaderboardEntry,
    LeaderboardProfile,
} from "@/lib/dev/backtestPrecision/leaderboards";
import { PROFILE_DESC_MAX_LENGTH } from "@/lib/dev/backtestPrecision/leaderboards/leaves";
import { endpoints } from "../../../endpoints";
import {
    agentReference,
    draftOf,
    isDirty,
    isValidWeight,
    rankPreview,
    weightsOf,
    type ProfileDraft,
} from "./draft";
import MetricRows from "./MetricRows";
import ProfilePicker from "./ProfilePicker";
import RankPreview from "./RankPreview";

const PROFILES_URL = endpoints.dev.backtestPrecisionLeaderboardProfiles;

export default function ProfileEditor({
    activeProfileName,
    dirtyRef,
    entries,
    onChanged,
    onClose,
    onSelectProfile,
    profiles,
}: {
    activeProfileName: string;
    /** Kept current so the dialog can warn before closing on unsaved edits. */
    dirtyRef: MutableRefObject<boolean>;
    entries: BacktestLeaderboardEntry[];
    onChanged: () => void;
    onClose: () => void;
    onSelectProfile: (name: string) => void;
    profiles: LeaderboardProfile[];
}) {
    // Shown in the footer: app snackbars render behind stacked dialogs.
    const [notice, setNotice] = useState<string | null>(null);
    useEffect(() => {
        const timer = notice
            ? setTimeout(() => setNotice(null), 4000)
            : undefined;
        return () => clearTimeout(timer);
    }, [notice]);
    // Mounts fresh on each dialog open — safe to seed state from props.
    const [saved, setSaved] = useState<ProfileDraft>(() =>
        draftOf(
            profiles.find((profile) => profile.name === activeProfileName) ??
                profiles[0],
        ),
    );
    const [draft, setDraft] = useState(saved);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const dirty = isDirty(draft, saved);
    useEffect(() => {
        dirtyRef.current = dirty;
    }, [dirty, dirtyRef]);

    const weights = useMemo(() => weightsOf(draft.rows), [draft.rows]);
    const preview = useMemo(
        () =>
            rankPreview(
                entries,
                weights,
                profiles.find((profile) => profile.name === draft.from)
                    ?.weights,
            ),
        [draft.from, entries, profiles, weights],
    );

    const name = draft.name.trim();
    const fromKey = draft.from?.toLowerCase();
    const nameTaken = profiles.some(
        (profile) =>
            profile.name.toLowerCase() === name.toLowerCase() &&
            profile.name.toLowerCase() !== fromKey,
    );
    const renaming = draft.from !== null && name.toLowerCase() !== fromKey;
    const status =
        draft.from === null ? "New" : renaming ? "Renaming" : "Editing";

    /** Opens another draft, asking first when edits would be lost. */
    const open = (next: ProfileDraft) => {
        if (dirty && !window.confirm("Discard unsaved changes?")) return;
        setSaved(next);
        setDraft(next);
        setError(null);
        setNotice(null);
    };

    /** Turns the current draft, edits included, into a new unsaved profile. */
    const duplicate = () => {
        setSaved(draftOf());
        setDraft({ ...draft, from: null, name: `${name} copy` });
        setError(null);
    };

    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            await axios.post(PROFILES_URL, {
                desc: draft.desc,
                from: draft.from ?? undefined,
                name,
                weights,
            });
            const next = { ...draft, desc: draft.desc.trim(), from: name, name };
            setSaved(next);
            setDraft(next);
            // A renamed profile keeps its place as the board's active one.
            if (draft.from === activeProfileName && renaming) {
                onSelectProfile(name);
            }
            onChanged();
            setNotice(`Saved "${name}"`);
        } catch (e) {
            setError(
                axios.isAxiosError(e)
                    ? (e.response?.data?.error ?? e.message)
                    : "Failed to save the profile.",
            );
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        const target = draft.from;
        if (target === null) return;
        if (
            !window.confirm(
                `Delete profile "${target}"? This cannot be undone.`,
            )
        ) {
            return;
        }
        setError(null);
        try {
            await axios.delete(PROFILES_URL, { data: { name: target } });
            const next = draftOf(
                profiles.find((profile) => profile.name !== target),
            );
            setSaved(next);
            setDraft(next);
            onChanged();
            setNotice(`Deleted "${target}"`);
        } catch {
            setError("Failed to delete the profile.");
        }
    };

    return (
        <>
            <Typography color="text.secondary" variant="body2">
                Each metric is scored from 0 (worst entry) to 100 (best entry),
                then the scores are combined by weight. Metrics marked ↓ are
                better when lower, and are flipped for you. A negative weight
                penalizes a metric.
            </Typography>

            <ProfilePicker
                onNew={() => open(draftOf())}
                onSelect={(profile) => open(draftOf(profile))}
                profiles={profiles}
                selected={draft.from}
            />

            <Divider />

            <Box
                sx={{
                    alignItems: "center",
                    display: "grid",
                    gap: 1.5,
                    gridTemplateColumns: "minmax(0, 1fr) auto auto",
                }}
            >
                <TextField
                    error={nameTaken}
                    helperText={
                        nameTaken && "Another profile already has this name."
                    }
                    inputProps={{ "aria-label": "Profile name", maxLength: 64 }}
                    label="Profile name"
                    onChange={(event) =>
                        setDraft({ ...draft, name: event.target.value })
                    }
                    size="small"
                    value={draft.name}
                />
                <Chip
                    color={
                        status === "New"
                            ? "success"
                            : renaming
                              ? "warning"
                              : "info"
                    }
                    label={status}
                    variant="outlined"
                />
                <CopyToClipboardIconButton
                    aria-label="Copy reference for an agent"
                    disabled={draft.from === null}
                    onCopied={() =>
                        setNotice(
                            `Copied: ${agentReference(draft.from ?? "")}`,
                        )
                    }
                    size="small"
                    text={agentReference(draft.from ?? "")}
                    tooltipTitle="Copy reference for an agent"
                />
            </Box>

            <TextField
                helperText={`${draft.desc.length}/${PROFILE_DESC_MAX_LENGTH}`}
                inputProps={{
                    "aria-label": "Profile description",
                    maxLength: PROFILE_DESC_MAX_LENGTH,
                }}
                label="Description (optional)"
                minRows={2}
                multiline
                onChange={(event) =>
                    setDraft({ ...draft, desc: event.target.value })
                }
                placeholder="What this profile is for"
                size="small"
                value={draft.desc}
            />

            <MetricRows
                onChange={(rows) => setDraft({ ...draft, rows })}
                rows={draft.rows}
            />

            {preview.length > 0 && <RankPreview rows={preview} />}

            {error && (
                <Typography color="error" variant="body2">
                    {error}
                </Typography>
            )}

            <Box sx={{ alignItems: "center", display: "flex", gap: 1, mt: 0.5 }}>
                {draft.from !== null && (
                    <>
                        <Button color="error" onClick={() => void remove()}>
                            Delete
                        </Button>
                        <Button onClick={duplicate}>Duplicate</Button>
                    </>
                )}
                <Box sx={{ flex: 1 }} />
                {notice && (
                    <Typography
                        color="success.main"
                        role="status"
                        variant="caption"
                    >
                        ✓ {notice}
                    </Typography>
                )}
                {dirty && !notice && (
                    <Typography color="warning.main" variant="caption">
                        Unsaved changes
                    </Typography>
                )}
                <Button onClick={onClose}>Close</Button>
                <Button
                    disabled={
                        saving ||
                        !dirty ||
                        name === "" ||
                        nameTaken ||
                        draft.rows.length === 0 ||
                        !draft.rows.every(isValidWeight)
                    }
                    onClick={() => void save()}
                    variant="contained"
                >
                    Save profile
                </Button>
            </Box>
        </>
    );
}
