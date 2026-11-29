"use client";

import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import { useEffect } from "react";

import { CopyText } from "@/components/ui/CopyText";
import type {
    BacktestLeaderboardEntry,
    BacktestLeaderboardMetrics,
} from "@/lib/dev/backtestPrecision/leaderboards";

import { HeaderTooltip, TABLE_GRID_SX, TABLE_HEAD_SX } from "./Leaderboards";
import {
    METRIC_GROUPS as GROUPS,
    metricCellText,
    metricsPlainText,
} from "./metrics-text";
import type { BacktestConfig } from "./types";
import type { LazyArtifact } from "./use-backtest-artifacts";

export default function MetricsStrip({
    artifact,
    backtestConfig,
}: {
    artifact: LazyArtifact<BacktestLeaderboardMetrics>;
    backtestConfig: BacktestConfig;
}) {
    const { data, ensure, error } = artifact;

    // Fetched eagerly once a run's cacheKey exists — this strip is the
    // headline readout, not an expandable section.
    useEffect(() => {
        void ensure();
    }, [ensure]);

    const entry = {
        backtestConfig,
        id: "current",
        leaderboard: data,
        t: 0,
    } as unknown as BacktestLeaderboardEntry;
    const label = backtestConfig.name || backtestConfig.range || "current";

    return (
        <TableContainer
            sx={{ borderBottom: 1, borderColor: "divider", px: 1, py: 0.5 }}
        >
            {error && (
                <Typography
                    component="div"
                    sx={{ color: "error.main", fontSize: "0.7rem" }}
                >
                    {error}
                </Typography>
            )}
            <Table size="small" sx={TABLE_GRID_SX}>
                <TableHead sx={TABLE_HEAD_SX}>
                    <TableRow>
                        {GROUPS.map((group) =>
                            group.children ? (
                                <TableCell
                                    align="center"
                                    colSpan={group.children.length}
                                    key={group.id}
                                >
                                    <HeaderTooltip title={group.tooltip}>
                                        <Button color="inherit" size="small">
                                            {group.label}
                                        </Button>
                                    </HeaderTooltip>
                                </TableCell>
                            ) : (
                                <TableCell
                                    align={group.align ?? "left"}
                                    key={group.id}
                                    rowSpan={2}
                                >
                                    <HeaderTooltip title={group.tooltip}>
                                        <span>{group.label}</span>
                                    </HeaderTooltip>
                                </TableCell>
                            ),
                        )}
                    </TableRow>
                    <TableRow>
                        {GROUPS.flatMap((group) =>
                            (group.children ?? []).map((child) => (
                                <TableCell align="center" key={child.id}>
                                    <HeaderTooltip title={child.tooltip}>
                                        <span>{child.label}</span>
                                    </HeaderTooltip>
                                </TableCell>
                            )),
                        )}
                    </TableRow>
                </TableHead>
                <TableBody>
                    <TableRow>
                        {GROUPS.flatMap((group) =>
                            group.children ?? [group],
                        ).map((leaf) => (
                            <TableCell key={leaf.id}>
                                {leaf.id === "label" ? (
                                    <Box sx={{ alignItems: "center", display: "flex", gap: 0.5 }}>
                                        {label}
                                        {data && (
                                            <CopyText
                                                label="leaderboard score as plain text"
                                                text={metricsPlainText(entry, label)}
                                                tooltip="Copy score as plain text"
                                            />
                                        )}
                                    </Box>
                                ) : (
                                    metricCellText(entry, leaf.id, label)
                                )}
                            </TableCell>
                        ))}
                    </TableRow>
                </TableBody>
            </Table>
        </TableContainer>
    );
}
