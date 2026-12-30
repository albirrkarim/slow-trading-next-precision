"use client";

import { Box, Typography } from "@mui/material";

import type { PreviewRow } from "./draft";

function moveLabel(move: number): string {
    if (move > 0) return `▲ ${move}`;
    if (move < 0) return `▼ ${-move}`;
    return "–";
}

export default function RankPreview({ rows }: { rows: PreviewRow[] }) {
    const compared = rows.some((row) => row.move !== null);
    return (
        <Box sx={{ backgroundColor: "action.hover", borderRadius: 1, p: 1.5 }}>
            <Typography
                color="text.secondary"
                sx={{ display: "block", mb: 0.75 }}
                variant="caption"
            >
                Preview: top {rows.length} under these weights.
                {compared && " Arrows show the change from the saved weights."}
            </Typography>
            {rows.map((row, index) => (
                <Box
                    key={row.id}
                    sx={{
                        alignItems: "center",
                        display: "grid",
                        fontSize: "0.8rem",
                        gap: 1,
                        gridTemplateColumns: "20px minmax(0, 1fr) 44px 44px",
                        py: 0.25,
                    }}
                >
                    <Typography color="text.secondary" sx={{ fontSize: "inherit" }}>
                        {index + 1}
                    </Typography>
                    <Typography noWrap sx={{ fontSize: "inherit" }}>
                        {row.label}
                    </Typography>
                    <Typography
                        color={
                            !row.move
                                ? "text.secondary"
                                : row.move > 0
                                  ? "success.main"
                                  : "error.main"
                        }
                        sx={{ fontSize: "inherit", textAlign: "right" }}
                    >
                        {row.move !== null && moveLabel(row.move)}
                    </Typography>
                    <Typography
                        sx={{
                            fontSize: "inherit",
                            fontWeight: 700,
                            textAlign: "right",
                        }}
                    >
                        {row.score.toFixed(1)}
                    </Typography>
                </Box>
            ))}
        </Box>
    );
}
