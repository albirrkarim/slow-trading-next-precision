"use client";

import QueryStatsIcon from "@mui/icons-material/QueryStats";
import { Box, Chip, IconButton, Tooltip, Typography } from "@mui/material";

import ButtonDialog from "@/components/ui/ButtonDialog";
import type { RuntimeConfigBacktest } from "@/lib/system/runtime";
import configBacktest from "@/lib/system/runtime/config-backtest";

import BacktestSourceDetails from "./BacktestSourceDetails";
import backtestMetrics from "./metrics";

/**
 * PROD:CONFIG_BACKTEST — one line naming the backtest behind the running
 * config with its headline metrics, and a button for the full run.
 */
export default function BacktestSource({
  backtest: saved,
  configHash,
}: {
  backtest: RuntimeConfigBacktest | undefined;
  /** Config hash of the settings running now. */
  configHash?: string;
}) {
  // A hash from an older hash recipe is not compared, so it never reads as "changed".
  const backtest = configBacktest.current(saved);
  if (!backtest) {
    return (
      <Typography color="text.secondary" component="div" sx={{ mt: 1 }} variant="caption">
        No backtest linked. Copy a config from the backtest leaderboard to link its run here.
      </Typography>
    );
  }
  const changed = Boolean(backtest.hash && configHash && backtest.hash !== configHash);
  return (
    <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", columnGap: 1, mt: 1, rowGap: 0.5 }}>
      <Typography color="text.secondary" variant="caption">
        Backtest
      </Typography>
      <Typography fontWeight={600} variant="body2">
        {backtestMetrics.name(backtest)}
      </Typography>
      {backtestMetrics.headline(backtest).map((metric) => (
        <Typography key={metric.id} variant="caption">
          <Box component="span" sx={{ color: "text.secondary" }}>
            {metric.label}
          </Box>{" "}
          <Box component="span" sx={{ fontWeight: 600 }}>
            {metric.value}
          </Box>
        </Typography>
      ))}
      {changed && (
        <Tooltip title="The settings have changed since this backtest. Its numbers describe the config as it was backtested, not as it runs now.">
          <Chip color="warning" label="settings changed since" size="small" variant="outlined" />
        </Tooltip>
      )}
      <ButtonDialog
        customButton={(handleOpen) => (
          <Tooltip title="Backtest behind this config">
            <IconButton aria-label="Backtest behind this config" onClick={handleOpen} size="small">
              <QueryStatsIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        maxWidth="md"
        title="Backtest"
        titleLong="Backtest behind this config"
      >
        {() => <BacktestSourceDetails backtest={backtest} configHash={configHash} />}
      </ButtonDialog>
    </Box>
  );
}
