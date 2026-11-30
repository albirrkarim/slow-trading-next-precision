"use client";

import AddIcon from "@mui/icons-material/Add";
import InsightsIcon from "@mui/icons-material/Insights";
import {
  Button,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
} from "@mui/material";
import type { ReactNode } from "react";
import { useState } from "react";

import featureIndicators, { type FeatureIndicatorDefs } from "@/lib/features/indicators";
import chartIndicators from "@/lib/system/utils/ui/chart-indicators";

import AddIndicatorDialog from "./AddIndicatorDialog";
import type { ChartIndicatorsApi } from "./useChartIndicators";

/**
 * The indicator menu's entries — "Add indicator…" (opens the indicator
 * picker, which also shows or hides Volatility Points) and, with captured
 * features, adding those — as a list a MUI `Menu` takes as children (it does
 * not accept a Fragment). Each entry runs its action, then `close`.
 */
export function indicatorMenuItems({
  indicators,
  hasVPoints,
  featureDefs,
  close,
  onAddIndicator,
}: {
  indicators: ChartIndicatorsApi;
  /** The chart has a vPoint layer (counted while shown). */
  hasVPoints: boolean;
  /** Indicator definitions captured with the trade/row. */
  featureDefs?: FeatureIndicatorDefs;
  close: () => void;
  /** Opens the indicator picker. */
  onAddIndicator: () => void;
}): ReactNode[] {
  const defs = Object.values(featureDefs ?? {});
  const missingDefs = defs.filter((def) => !chartIndicators.hasDef(indicators.config, def)).length;
  const run = (action: () => void) => () => {
    action();
    close();
  };
  const onChart =
    indicators.config.vwaps.length +
    indicators.config.supertrends.length +
    indicators.config.emas.length +
    (hasVPoints && indicators.config.vPoints ? 1 : 0);

  return [
    <MenuItem key="add" onClick={run(onAddIndicator)}>
      <ListItemIcon>
        <AddIcon fontSize="small" />
      </ListItemIcon>
      <ListItemText primary="Add indicator…" secondary={`${onChart} on chart`} />
    </MenuItem>,
    defs.length > 0 && (
      <MenuItem
        disabled={missingDefs === 0}
        key="defs"
        onClick={run(() => indicators.addFromDefs(featureDefs ?? {}))}
      >
        <ListItemIcon>
          <AddIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText
          primary={
            missingDefs === 0
              ? "Captured features — all on chart"
              : `From captured features (${missingDefs} new)`
          }
          secondary={
            <>
              {defs.map((def) => (
                <span key={def.id} style={{ display: "block" }}>
                  {chartIndicators.hasDef(indicators.config, def) ? "✓ " : "+ "}
                  {def.id}: {featureIndicators.config.summary(def)}
                </span>
              ))}
            </>
          }
          slotProps={{ secondary: { sx: { maxWidth: 300 } } }}
        />
      </MenuItem>
    ),
  ].filter(Boolean);
}

export default function IndicatorsMenu({
  indicators,
  hasVPoints,
  featureDefs,
}: {
  indicators: ChartIndicatorsApi;
  /** The chart has a vPoint layer to toggle. */
  hasVPoints: boolean;
  /** Indicator definitions captured with the trade/row. */
  featureDefs?: FeatureIndicatorDefs;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [picking, setPicking] = useState(false);
  const close = () => setAnchorEl(null);

  return (
    <>
      <Button
        onClick={(event) => setAnchorEl(event.currentTarget)}
        size="small"
        startIcon={<InsightsIcon fontSize="small" />}
        sx={{ height: 34, textTransform: "none" }}
        variant="outlined"
      >
        Indicators
      </Button>
      <Menu
        anchorEl={anchorEl}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        onClose={close}
        open={Boolean(anchorEl)}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        {indicatorMenuItems({ close, featureDefs, hasVPoints, indicators, onAddIndicator: () => setPicking(true) })}
      </Menu>
      <AddIndicatorDialog
        hasVPoints={hasVPoints}
        indicators={indicators}
        onClose={() => setPicking(false)}
        open={picking}
      />
    </>
  );
}
