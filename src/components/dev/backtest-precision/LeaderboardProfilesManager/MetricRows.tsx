"use client";

import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import {
    Box,
    Button,
    IconButton,
    MenuItem,
    TextField,
    Tooltip,
    Typography,
} from "@mui/material";
import { Fragment } from "react";

import {
    LOWER_IS_BETTER,
    PROFILE_METRICS,
    PROFILE_WEIGHT_MAX,
} from "@/lib/dev/backtestPrecision/leaderboards/leaves";
import {
    isValidWeight,
    nextUnusedMetric,
    sharesOf,
    type WeightRow,
} from "./draft";

function metricLabel(id: string): string {
    const metric = PROFILE_METRICS.find((candidate) => candidate.id === id);
    if (!metric) return id;
    return `${metric.label} ${LOWER_IS_BETTER.has(id) ? "↓" : "↑"}`;
}

export default function MetricRows({
    onChange,
    rows,
}: {
    onChange: (rows: WeightRow[]) => void;
    rows: WeightRow[];
}) {
    const shares = sharesOf(rows);
    const unused = nextUnusedMetric(rows);
    const patch = (index: number, change: Partial<WeightRow>) =>
        onChange(
            rows.map((row, i) => (i === index ? { ...row, ...change } : row)),
        );

    return (
        <>
            <Box
                sx={{
                    alignItems: "center",
                    display: "grid",
                    gap: 1.5,
                    gridTemplateColumns: "minmax(0, 1fr) 110px 56px 40px",
                }}
            >
                {rows.map((row, index) => {
                    const share = shares[index];
                    const valid = isValidWeight(row);
                    return (
                        <Fragment key={index}>
                            <TextField
                                inputProps={{
                                    "aria-label": `Metric ${index + 1}`,
                                }}
                                label="Metric"
                                onChange={(event) =>
                                    patch(index, { id: event.target.value })
                                }
                                select
                                SelectProps={{
                                    renderValue: (value) =>
                                        metricLabel(String(value)),
                                }}
                                size="small"
                                value={row.id}
                            >
                                {PROFILE_METRICS.map((metric) => {
                                    const lower = LOWER_IS_BETTER.has(
                                        metric.id,
                                    );
                                    const taken = rows.some(
                                        (other, i) =>
                                            i !== index &&
                                            other.id === metric.id,
                                    );
                                    return (
                                        <MenuItem
                                            disabled={taken}
                                            key={metric.id}
                                            value={metric.id}
                                        >
                                            <Box
                                                sx={{
                                                    alignItems: "center",
                                                    display: "flex",
                                                    gap: 0.75,
                                                }}
                                            >
                                                {metric.label}
                                                <Typography
                                                    color={
                                                        lower
                                                            ? "warning.main"
                                                            : "success.main"
                                                    }
                                                    component="span"
                                                    sx={{ fontSize: "0.7rem" }}
                                                >
                                                    {taken
                                                        ? "already used"
                                                        : lower
                                                          ? "↓ lower is better"
                                                          : "↑ higher is better"}
                                                </Typography>
                                            </Box>
                                        </MenuItem>
                                    );
                                })}
                            </TextField>
                            <TextField
                                error={!valid}
                                inputProps={{
                                    "aria-label": `Weight ${index + 1}`,
                                    max: PROFILE_WEIGHT_MAX,
                                    min: -PROFILE_WEIGHT_MAX,
                                    step: 0.1,
                                }}
                                label="Weight"
                                onChange={(event) =>
                                    patch(index, { weight: event.target.value })
                                }
                                size="small"
                                type="number"
                                value={row.weight}
                            />
                            <Tooltip
                                title={
                                    share === null
                                        ? `Enter a number within ±${PROFILE_WEIGHT_MAX}`
                                        : share < 0
                                          ? "Share of the score, as a penalty"
                                          : "Share of the score"
                                }
                            >
                                <Typography
                                    color={
                                        share === null || share < 0
                                            ? "error.main"
                                            : "text.secondary"
                                    }
                                    sx={{
                                        fontSize: "0.85rem",
                                        fontWeight: 600,
                                        textAlign: "right",
                                    }}
                                >
                                    {share === null
                                        ? "–"
                                        : `${Math.round(share)}%`}
                                </Typography>
                            </Tooltip>
                            <IconButton
                                aria-label={`Remove metric ${index + 1}`}
                                onClick={() =>
                                    onChange(rows.filter((_, i) => i !== index))
                                }
                                size="small"
                            >
                                <DeleteIcon fontSize="small" />
                            </IconButton>
                        </Fragment>
                    );
                })}
            </Box>

            <Button
                disabled={!unused}
                onClick={() =>
                    unused &&
                    onChange([
                        ...rows,
                        {
                            id: unused,
                            weight: rows[rows.length - 1]?.weight || "1",
                        },
                    ])
                }
                size="small"
                startIcon={<AddIcon />}
                sx={{ alignSelf: "flex-start" }}
            >
                Add metric
            </Button>
        </>
    );
}
