"use client";

import { Box, MenuItem, TextField, Typography } from "@mui/material";

import SettingsInfoField from "@/components/settings/Components/SettingsInfoField";
import type { ManualAlertVPointSource } from "@/lib/system/alerts/types";

import { AlertTitle } from "./AlertHelp";

const DEFAULT_FRESH: ManualAlertVPointSource = { mode: "fresh", move: 5, retrace: 1 };

/** A positive percent from a field, else the previous value. */
function percent(text: string, fallback: number): number {
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export default function AlertVPointSource({
  source,
  onChange,
}: {
  /** Undefined = the engine's stored points. */
  source: ManualAlertVPointSource | undefined;
  onChange: (source: ManualAlertVPointSource | undefined) => void;
}) {
  const fresh = source?.mode === "fresh" ? source : undefined;

  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <AlertTitle info="Where the two volatility point checks read their points. The engine's stored points exist only for coins in Symbols and use the engine's thresholds. Detect fresh works for any coin with your own thresholds: the same choice as the chart's Volatility Points source.">
        Volatility points
      </AlertTitle>
      <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
        <TextField
          label="Source"
          onChange={(event) => onChange(event.target.value === "fresh" ? (fresh ?? DEFAULT_FRESH) : undefined)}
          select
          size="small"
          sx={{ flex: 1, minWidth: 200 }}
          value={fresh ? "fresh" : "stored"}
        >
          <MenuItem value="stored">Engine&apos;s stored points</MenuItem>
          <MenuItem value="fresh">Detect fresh</MenuItem>
        </TextField>
        {fresh && (
          <>
            <SettingsInfoField
              info="Percent move from the last pivot that starts a sequence."
              label="Move %"
              onChange={(event) => onChange({ ...fresh, move: percent(event.target.value, fresh.move) })}
              size="small"
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              sx={{ width: 124 }}
              value={fresh.move}
            />
            <SettingsInfoField
              info="Percent pullback from the extreme that confirms a pivot."
              label="Retrace %"
              onChange={(event) => onChange({ ...fresh, retrace: percent(event.target.value, fresh.retrace) })}
              size="small"
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              sx={{ width: 124 }}
              value={fresh.retrace}
            />
          </>
        )}
      </Box>
      <Typography color="text.secondary" variant="caption">
        {fresh
          ? "Detected on 5m candles for any coin. Levels count from the last 30 days, so they can differ from the chart's, which counts from the candles it has loaded."
          : "Only coins in Symbols, with the engine's thresholds."}
      </Typography>
    </Box>
  );
}
