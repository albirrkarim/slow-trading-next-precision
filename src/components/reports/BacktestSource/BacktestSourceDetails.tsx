"use client";

import { Alert, Box, Stack, Typography } from "@mui/material";

import { formatRangeWindow, formatTime } from "@/components/dev/backtest-precision/Leaderboards/format";
import ConfigHashChip from "@/components/ui/ConfigHashChip";
import type { RuntimeConfigBacktest } from "@/lib/system/runtime";

import BacktestMetricGroups from "./BacktestMetricGroups";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ alignItems: "center", display: "flex", gap: 1, minHeight: 28 }}>
      <Typography color="text.secondary" sx={{ minWidth: 120 }} variant="caption">
        {label}
      </Typography>
      <Typography component="div" variant="body2">
        {children}
      </Typography>
    </Box>
  );
}

/**
 * PROD:CONFIG_BACKTEST — the saved backtest run behind a config: which run,
 * whether the running settings still match it, and every leaderboard metric.
 */
export default function BacktestSourceDetails({
  backtest,
  configHash,
}: {
  backtest: RuntimeConfigBacktest;
  /** Config hash of the settings running now. */
  configHash?: string;
}) {
  const run = backtest.backtestConfig as { range?: unknown };
  const window = formatRangeWindow(backtest.backtestConfig);
  const changed = Boolean(backtest.hash && configHash && backtest.hash !== configHash);
  return (
    <Stack gap={2}>
      {changed && (
        <Alert severity="warning">
          The settings have changed since this backtest, so these numbers describe the config as it
          was backtested, not as it runs now. Run the backtest again to refresh them.
        </Alert>
      )}
      <Box>
        <Fact label="Run">{backtest.label || backtest.id}</Fact>
        <Fact label="Range">
          {typeof run.range === "string" ? run.range : "-"}
          {window && ` (${window})`}
        </Fact>
        <Fact label="Saved">{formatTime(backtest.t)}</Fact>
        <Fact label="Run id">
          <Box component="span" sx={{ fontFamily: "monospace" }}>
            {backtest.id}
          </Box>
        </Fact>
        <Fact label="Config hash">
          <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 0.75 }}>
            <ConfigHashChip hash={backtest.hash} match={!changed && Boolean(configHash)} />
            {backtest.hash ? "backtested" : "not recorded"}
            {changed && (
              <>
                <ConfigHashChip hash={configHash} />
                running now
              </>
            )}
          </Box>
        </Fact>
      </Box>
      <BacktestMetricGroups backtest={backtest} />
    </Stack>
  );
}
