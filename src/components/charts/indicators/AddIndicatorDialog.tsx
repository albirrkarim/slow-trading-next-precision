"use client";

import AddIcon from "@mui/icons-material/Add";
import SearchIcon from "@mui/icons-material/Search";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOffOutlined";
import VisibilityIcon from "@mui/icons-material/VisibilityOutlined";
import { Box, Button, Chip, InputAdornment, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";

import DialogBlur from "@/components/ui/DialogBlur";

import type { ChartIndicatorsApi } from "./useChartIndicators";

/**
 * One indicator the charts can draw: either added as many times as wanted
 * (`add`, `count`), or a single layer shown or hidden (`shown`, `toggle`).
 */
type CatalogEntry = {
  key: string;
  name: string;
  description: string;
} & (
  | { kind: "instance"; count: (indicators: ChartIndicatorsApi) => number; add: (indicators: ChartIndicatorsApi) => void }
  | { kind: "layer"; shown: (indicators: ChartIndicatorsApi) => boolean; toggle: (indicators: ChartIndicatorsApi) => void }
);

/** The Volatility Points layer: offered only on charts that have one. */
const VPOINTS_KEY = "vpoints";

/** Every indicator the charts can draw; a new kind is one more entry here. */
const CATALOG: CatalogEntry[] = [
  {
    description:
      "The volatility points the engine trades on: tops (T) and bottoms (B) with their level and the max move up and down since. From the stored points or detected fresh.",
    key: VPOINTS_KEY,
    kind: "layer",
    name: "Volatility Points",
    shown: (indicators) => indicators.config.vPoints,
    toggle: (indicators) => indicators.setVPoints(!indicators.config.vPoints),
  },
  {
    add: (indicators) => indicators.addVwap(),
    count: (indicators) => indicators.config.vwaps.length,
    kind: "instance",
    description: "Volume-weighted average price from an anchor (session, week, month, a volatility point…), with σ bands.",
    key: "vwap",
    name: "VWAP (Anchored)",
  },
  {
    add: (indicators) => indicators.addSupertrend(),
    count: (indicators) => indicators.config.supertrends.length,
    kind: "instance",
    description: "ATR trailing line that flips with the trend: green below price in an uptrend, red above in a downtrend.",
    key: "supertrend",
    name: "Supertrend",
  },
  {
    add: (indicators) => indicators.addEma(),
    count: (indicators) => indicators.config.emas.length,
    kind: "instance",
    description: "Exponential moving average of the close (or hl2 / hlc3), on the chart's candles or a fixed timeframe.",
    key: "ema",
    name: "EMA",
  },
];

/** True when every word of `query` appears in the entry's name or description. */
function matches(entry: CatalogEntry, query: string): boolean {
  const text = `${entry.name} ${entry.description}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

/**
 * The indicator picker: search the indicators the charts can draw, add them,
 * or show or hide a single layer such as Volatility Points. It stays open so
 * several can be added; each one's settings open from its row in the chart's
 * indicator list.
 */
export default function AddIndicatorDialog({
  open,
  onClose,
  indicators,
  hasVPoints,
}: {
  open: boolean;
  onClose: () => void;
  indicators: ChartIndicatorsApi;
  /** The chart has a Volatility Points layer to show or hide. */
  hasVPoints: boolean;
}) {
  const [query, setQuery] = useState("");
  const [added, setAdded] = useState<string | null>(null);
  const shown = CATALOG.filter((entry) => (hasVPoints || entry.key !== VPOINTS_KEY) && matches(entry, query));
  const close = () => {
    setQuery("");
    setAdded(null);
    onClose();
  };

  return (
    <DialogBlur maxWidth="sm" onClose={close} open={open} title="Add indicator">
      <Stack gap={1.5} sx={{ p: 1 }}>
        <TextField
          autoFocus
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search indicators"
          size="small"
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
          value={query}
        />
        {shown.length === 0 && (
          <Typography color="text.secondary" sx={{ py: 2, textAlign: "center" }} variant="body2">
            No indicator matches “{query}”.
          </Typography>
        )}
        {shown.map((entry) => {
          const count = entry.kind === "instance" ? entry.count(indicators) : 0;
          const on = entry.kind === "layer" && entry.shown(indicators);
          return (
            <Box
              key={entry.key}
              sx={{
                alignItems: "center",
                border: 1,
                borderColor: "divider",
                borderRadius: 1,
                display: "flex",
                gap: 1.5,
                px: 1.5,
                py: 1,
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack alignItems="center" direction="row" gap={1}>
                  <Typography fontWeight={600} variant="body2">
                    {entry.name}
                  </Typography>
                  {count > 0 && <Chip label={`${count} on chart`} size="small" variant="outlined" />}
                  {on && <Chip color="success" label="Shown" size="small" variant="outlined" />}
                </Stack>
                <Typography color="text.secondary" variant="caption">
                  {entry.description}
                </Typography>
              </Box>
              {entry.kind === "instance" ? (
                <Button
                  onClick={() => {
                    entry.add(indicators);
                    setAdded(entry.name);
                  }}
                  size="small"
                  startIcon={<AddIcon />}
                  variant="outlined"
                >
                  Add
                </Button>
              ) : (
                <Button
                  onClick={() => entry.toggle(indicators)}
                  size="small"
                  startIcon={on ? <VisibilityOffIcon /> : <VisibilityIcon />}
                  sx={{ minWidth: 84 }}
                  variant={on ? "text" : "outlined"}
                >
                  {on ? "Hide" : "Show"}
                </Button>
              )}
            </Box>
          );
        })}
        <Typography color="text.secondary" variant="caption">
          {added
            ? `${added} added to every chart. Its settings open from its row in the chart's indicator list.`
            : "An added indicator shows on every chart. Its settings open from its row in the chart's indicator list."}
        </Typography>
      </Stack>
    </DialogBlur>
  );
}
