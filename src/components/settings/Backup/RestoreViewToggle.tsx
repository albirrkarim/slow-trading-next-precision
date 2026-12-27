"use client";

import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import ClearIcon from "@mui/icons-material/Clear";
import NotesIcon from "@mui/icons-material/Notes";
import { Box, IconButton, ToggleButton, ToggleButtonGroup, Tooltip } from "@mui/material";

export type RestoreView = "text" | "tree";

/** Switches the pasted config between the JSON tree and its raw text, or clears it. */
export default function RestoreViewToggle({
  canTree,
  onChange,
  onClear,
  view,
}: {
  /** False while the pasted text is not a JSON object: the tree is unavailable. */
  canTree: boolean;
  onChange: (view: RestoreView) => void;
  onClear: () => void;
  view: RestoreView;
}) {
  return (
    <Box sx={{ alignItems: "center", display: "flex", gap: 0.5 }}>
      <ToggleButtonGroup
        aria-label="Pasted config view"
        exclusive
        onChange={(_event, next: RestoreView | null) => {
          if (next) onChange(next);
        }}
        size="small"
        value={view}
      >
        <ToggleButton aria-label="Tree" disabled={!canTree} sx={{ gap: 0.5, py: 0.25 }} value="tree">
          <AccountTreeOutlinedIcon fontSize="small" />
          Tree
        </ToggleButton>
        <ToggleButton aria-label="Text" sx={{ gap: 0.5, py: 0.25 }} value="text">
          <NotesIcon fontSize="small" />
          Text
        </ToggleButton>
      </ToggleButtonGroup>
      <Tooltip title="Clear to paste another config">
        <IconButton aria-label="Clear pasted config" onClick={onClear} size="small">
          <ClearIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Box>
  );
}
