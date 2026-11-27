"use client";

import { Alert, Box, CircularProgress, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useEffect, useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { formatHeatRatio } from "@/components/reports/TradesTableSection/format";
import HeaderMetrics from "@/components/ui/HeaderMetrics";
import type { Position } from "@/lib/system/trading";

import rDistribution, { type RBucket } from "./r-distribution";
import type { LazyArtifact } from "./use-backtest-artifacts";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography color="text.secondary" variant="caption">
        {label}
      </Typography>
      <Typography fontWeight={700} sx={{ fontVariantNumeric: "tabular-nums" }} variant="body2">
        {value}
      </Typography>
    </Box>
  );
}

function BucketTooltip({ active, payload, total }: { active?: boolean; payload?: { payload: RBucket }[]; total: number }) {
  const bucket = payload?.[0]?.payload;
  if (!active || !bucket) return null;
  return (
    <Box sx={{ bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 1, px: 1, py: 0.5 }}>
      <Typography fontWeight={700} variant="caption" component="div">
        {bucket.label === "∞" ? "∞ (never dipped)" : `${bucket.label} R`}
      </Typography>
      <Typography variant="caption" component="div">
        {bucket.count} trades · {total ? ((bucket.count / total) * 100).toFixed(1) : "0"}%
      </Typography>
    </Box>
  );
}

/** Body — mounts only while expanded, so the positions artifact stays lazy. */
function RiskRewardBody({ positions }: { positions: LazyArtifact<Position[]> }) {
  const theme = useTheme();
  const { ensure } = positions;
  useEffect(() => {
    void ensure();
  }, [ensure]);
  const distribution = useMemo(() => rDistribution.compute(positions.data ?? []), [positions.data]);

  if (positions.error) return <Alert severity="error">{positions.error}</Alert>;
  if (!positions.data) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
        <CircularProgress size={24} />
      </Box>
    );
  }
  if (distribution.trades === 0) {
    return (
      <Typography color="text.secondary" variant="body2">
        No closed trades.
      </Typography>
    );
  }

  return (
    <Box>
      <Typography color="text.secondary" variant="caption" component="p" sx={{ mb: 1 }}>
        R = PnL Final USD ÷ |Max Down USD| per closed trade, same as the Trade History R column.
      </Typography>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2, mb: 1 }}>
        <Stat label="Trades" value={String(distribution.trades)} />
        <Stat label="Avg R" value={formatHeatRatio(distribution.meanR)} />
        <Stat label="Median R" value={formatHeatRatio(distribution.medianR)} />
        <Stat label="Never dipped" value={String(distribution.noDip)} />
      </Box>
      <Box sx={{ height: 200, minWidth: 0 }}>
        <ResponsiveContainer height="100%" minWidth={0} width="100%">
          <BarChart barCategoryGap={2} data={distribution.buckets} margin={{ bottom: 0, left: -24, right: 4, top: 4 }}>
            <CartesianGrid stroke={theme.palette.divider} strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="label"
              interval={0}
              stroke={theme.palette.text.secondary}
              tick={{ fill: theme.palette.text.secondary, fontSize: 10 }}
              tickFormatter={(label: string) => label.split("…")[0]}
            />
            <YAxis allowDecimals={false} stroke={theme.palette.text.secondary} tick={{ fill: theme.palette.text.secondary, fontSize: 10 }} />
            <Tooltip content={<BucketTooltip total={distribution.trades} />} cursor={{ fill: theme.palette.action.hover }} />
            <Bar dataKey="count" isAnimationActive={false} radius={[4, 4, 0, 0]}>
              {distribution.buckets.map((bucket) => (
                <Cell
                  fill={bucket.sign < 0 ? theme.palette.error.main : theme.palette.success.main}
                  key={bucket.label}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Box>
    </Box>
  );
}

export default function BacktestRiskReward({ positions }: { positions: LazyArtifact<Position[]> }) {
  return (
    <HeaderMetrics
      defaultExpanded={false}
      rememberExpand="backtest-precision:risk-reward"
      title={
        <Typography variant="body1" sx={{ fontWeight: "bold" }}>
          Risk reward
        </Typography>
      }
    >
      {(expanded) => expanded && <RiskRewardBody positions={positions} />}
    </HeaderMetrics>
  );
}
