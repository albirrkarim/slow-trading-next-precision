"use client";

import GridViewIcon from "@mui/icons-material/GridView";
import { Box, Button, Popover, Typography } from "@mui/material";
import { useState } from "react";

import { MAX_COLUMNS, MAX_ROWS } from "./live-layout";

const CELL_PX = 26;

/**
 * Chart-grid size picker, like inserting a table: move over the squares to
 * the size you want and click. The button shows the current size.
 */
export default function LayoutPicker({
  columns,
  rows,
  onChange,
}: {
  columns: number;
  rows: number;
  onChange: (columns: number, rows: number) => void;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [hover, setHover] = useState<{ columns: number; rows: number } | null>(null);
  const shown = hover ?? { columns, rows };
  const count = shown.columns * shown.rows;

  return (
    <>
      <Button
        onClick={(event) => setAnchorEl(event.currentTarget)}
        size="small"
        startIcon={<GridViewIcon fontSize="small" />}
        sx={{ height: 30, textTransform: "none" }}
        title="How many charts to show side by side and stacked"
        variant="outlined"
      >
        {columns} × {rows}
      </Button>
      <Popover
        anchorEl={anchorEl}
        anchorOrigin={{ horizontal: "right", vertical: "bottom" }}
        onClose={() => {
          setAnchorEl(null);
          setHover(null);
        }}
        open={Boolean(anchorEl)}
        transformOrigin={{ horizontal: "right", vertical: "top" }}
      >
        <Box sx={{ display: "grid", gap: 1, p: 1.5 }}>
          <Typography fontWeight={700} variant="body2">
            {shown.columns} × {shown.rows} · {count} chart{count === 1 ? "" : "s"}
          </Typography>
          <Box
            onMouseLeave={() => setHover(null)}
            sx={{ display: "grid", gap: 0.5, gridTemplateColumns: `repeat(${MAX_COLUMNS}, ${CELL_PX}px)` }}
          >
            {Array.from({ length: MAX_ROWS * MAX_COLUMNS }, (_, index) => {
              const cell = { columns: (index % MAX_COLUMNS) + 1, rows: Math.floor(index / MAX_COLUMNS) + 1 };
              const inside = cell.columns <= shown.columns && cell.rows <= shown.rows;
              return (
                <Box
                  aria-label={`${cell.columns} columns by ${cell.rows} rows`}
                  component="button"
                  key={index}
                  onClick={() => {
                    onChange(cell.columns, cell.rows);
                    setAnchorEl(null);
                    setHover(null);
                  }}
                  onFocus={() => setHover(cell)}
                  onMouseEnter={() => setHover(cell)}
                  sx={{
                    bgcolor: inside ? "primary.main" : "action.hover",
                    border: 1,
                    borderColor: inside ? "primary.main" : "divider",
                    borderRadius: 0.5,
                    cursor: "pointer",
                    height: CELL_PX,
                    p: 0,
                    width: CELL_PX,
                  }}
                  type="button"
                />
              );
            })}
          </Box>
          <Typography color="text.secondary" variant="caption">
            Columns × rows. Each chart keeps its own coin and timeframe.
          </Typography>
        </Box>
      </Popover>
    </>
  );
}
