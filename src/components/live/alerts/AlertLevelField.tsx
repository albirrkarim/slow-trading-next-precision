"use client";

import { Box, MenuItem, TextField } from "@mui/material";

import indicators, { type FeatureIndicatorConfig } from "@/lib/features/indicators";
import type { ManualAlertLevel } from "@/lib/system/alerts/types";

/** σ offsets offered for a VWAP level. */
const BANDS = [-3, -2, -1, 0, 1, 2, 3];

/**
 * Picks an indicator level: the instance, and for a VWAP how many σ away
 * from it. `types` narrows the instances offered.
 */
export default function AlertLevelField({
  value,
  list,
  types,
  label = "Indicator",
  onChange,
}: {
  value: ManualAlertLevel;
  list: FeatureIndicatorConfig[];
  types?: FeatureIndicatorConfig["type"][];
  label?: string;
  onChange: (value: ManualAlertLevel) => void;
}) {
  const options = list.filter((item) => !types || types.includes(item.type));
  const selected = list.find((item) => item.id === value.ind);

  return (
    <Box sx={{ display: "flex", flex: 1, gap: 1, minWidth: 0 }}>
      <TextField
        error={!selected}
        label={label}
        onChange={(event) => onChange({ ind: event.target.value })}
        select
        size="small"
        sx={{ flex: 1, minWidth: 0 }}
        value={selected ? value.ind : ""}
      >
        {options.length === 0 && <MenuItem disabled>Add an alert indicator first</MenuItem>}
        {options.map((item) => (
          <MenuItem key={item.id} value={item.id}>
            {indicators.config.summary(item)}
          </MenuItem>
        ))}
      </TextField>
      {selected?.type === "vwap" && (
        <TextField
          label="Band"
          onChange={(event) => {
            const band = Number(event.target.value);
            onChange(band ? { band, ind: value.ind } : { ind: value.ind });
          }}
          select
          size="small"
          sx={{ width: 92 }}
          value={value.band ?? 0}
        >
          {BANDS.map((band) => (
            <MenuItem key={band} value={band}>
              {band === 0 ? "VWAP" : `${band > 0 ? "+" : "−"}${Math.abs(band)}σ`}
            </MenuItem>
          ))}
        </TextField>
      )}
    </Box>
  );
}
