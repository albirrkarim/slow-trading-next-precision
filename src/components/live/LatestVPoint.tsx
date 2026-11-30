"use client";

import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import { Box, Tooltip, Typography } from "@mui/material";

import type { Marker } from "@/lib/system/utils/ui/chart-markers";

/** "11/30 04:15 UTC" — the time of the point's candle, matching the chart's time axis. */
function utc(seconds: number): string {
  return `${new Date(seconds * 1000).toLocaleString([], {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  })} UTC`;
}

/**
 * The coin's newest volatility point in the toolbar, with the same label and
 * color as its marker on the chart (level, move, id, and its ↑/↓ since it
 * formed), so it can be read without finding the arrow on the chart.
 */
export default function LatestVPoint({ marker }: { marker: Marker }) {
  const Arrow = marker.shape === "arrowDown" ? ArrowDownwardIcon : ArrowUpwardIcon;
  return (
    <Tooltip
      arrow
      title={
        <>
          Latest volatility point, {utc(marker.time)}
          {marker.tooltipText && (
            <>
              <br />
              {marker.tooltipText}
            </>
          )}
        </>
      }
    >
      <Box sx={{ alignItems: "center", color: marker.color, display: "inline-flex", gap: 0.25, minWidth: 0 }}>
        <Arrow sx={{ fontSize: 15 }} />
        <Typography
          sx={{ fontVariantNumeric: "tabular-nums", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          variant="caption"
        >
          {marker.text}
        </Typography>
      </Box>
    </Tooltip>
  );
}
