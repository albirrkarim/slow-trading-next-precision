"use client";

import ViewColumnIcon from "@mui/icons-material/ViewColumn";
import { Button, Checkbox, ListItemText, ListSubheader, Menu, MenuItem } from "@mui/material";
import { createContext, useState } from "react";

import type { TradeTableView } from "./useTradeTableView";

const OPTIONS: { key: keyof TradeTableView; label: string }[] = [
  { key: "heatRatio", label: "R (PnL / Max Down)" },
  { key: "feature", label: "Feature preview" },
  { key: "messages", label: "Entry/exit messages" },
  { key: "price", label: "Coin price" },
  { key: "vPointId", label: "vPoint ID" },
  { key: "notes", label: "Notes" },
];

/**
 * Toolbar slot a filter bar offers the table below it, so the View button
 * sits beside the filters instead of on its own row. `undefined` means no
 * host (the table renders the button itself); `null` means the host has
 * not mounted its slot yet.
 */
export const TradeTableViewSlotContext = createContext<HTMLElement | null | undefined>(undefined);

export default function TradeTableViewMenu({
  view,
  onChange,
  hasNotes,
}: {
  view: TradeTableView;
  onChange: (patch: Partial<TradeTableView>) => void;
  /** Notes are editable here; read-only tables never show them. */
  hasNotes: boolean;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const options = OPTIONS.filter((option) => hasNotes || option.key !== "notes");

  return (
    <>
      <Button
        onClick={(event) => setAnchorEl(event.currentTarget)}
        size="small"
        startIcon={<ViewColumnIcon fontSize="small" />}
        sx={{ height: 40, textTransform: "none" }}
        title="Choose what the table shows"
        variant="outlined"
      >
        View
      </Button>
      <Menu
        anchorEl={anchorEl}
        anchorOrigin={{ horizontal: "right", vertical: "bottom" }}
        onClose={() => setAnchorEl(null)}
        open={Boolean(anchorEl)}
        transformOrigin={{ horizontal: "right", vertical: "top" }}
      >
        <ListSubheader sx={{ lineHeight: "32px" }}>Show in the table</ListSubheader>
        {options.map(({ key, label }) => (
          <MenuItem dense key={key} onClick={() => onChange({ [key]: !view[key] })}>
            <Checkbox checked={view[key]} edge="start" size="small" tabIndex={-1} />
            <ListItemText primary={label} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
