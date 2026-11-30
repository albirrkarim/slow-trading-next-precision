"use client";

import { Chip, Tooltip } from "@mui/material";

/** The engine's mode as a small chip; what it means for this dialog is on hover. */
export default function ManualModeChip({ isLive, info }: { isLive: boolean; info: string }) {
  return (
    <Tooltip arrow title={info}>
      <Chip color={isLive ? "error" : "default"} label={isLive ? "Live" : "Sandbox"} size="small" variant="outlined" />
    </Tooltip>
  );
}
