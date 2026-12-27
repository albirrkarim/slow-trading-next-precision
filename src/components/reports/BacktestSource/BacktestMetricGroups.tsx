"use client";

import { Box, Typography } from "@mui/material";

import { HeaderTooltip } from "@/components/dev/backtest-precision/Leaderboards/HeaderTooltip";
import type { RuntimeConfigBacktest } from "@/lib/system/runtime";

import backtestMetrics from "./metrics";

/**
 * PROD:CONFIG_BACKTEST — a run's metrics laid out like the leaderboard
 * table's header: one block per column group, its columns side by side.
 */
export default function BacktestMetricGroups({ backtest }: { backtest: RuntimeConfigBacktest }) {
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
      {backtestMetrics.groups(backtest).map((group) => (
        <Box
          key={group.title}
          sx={{
            border: 1,
            borderColor: "divider",
            borderRadius: 1,
            flex: `${group.metrics.length} 1 ${group.metrics.length * 84}px`,
            overflow: "hidden",
          }}
        >
          <HeaderTooltip title={group.tooltip}>
            <Typography
              sx={{ bgcolor: "action.hover", display: "block", fontWeight: 700, px: 1, py: 0.5, textAlign: "center" }}
              variant="caption"
            >
              {group.title}
            </Typography>
          </HeaderTooltip>
          <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${group.metrics.length}, minmax(0, 1fr))` }}>
            {group.metrics.map((metric, index) => (
              <Box
                key={metric.id}
                sx={{ borderColor: "divider", borderLeft: index === 0 ? 0 : 1, px: 1, py: 0.5, textAlign: "center" }}
              >
                {metric.label && (
                  <HeaderTooltip title={metric.tooltip}>
                    <Typography color="text.secondary" sx={{ display: "block" }} variant="caption">
                      {metric.label}
                    </Typography>
                  </HeaderTooltip>
                )}
                <Typography fontWeight={700} sx={{ fontVariantNumeric: "tabular-nums" }} variant="body2">
                  {metric.value}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>
      ))}
    </Box>
  );
}
