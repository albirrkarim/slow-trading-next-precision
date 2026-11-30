"use client";

import { Box, Chip, Divider, Typography } from "@mui/material";
import type { ReactNode } from "react";

import DialogBlur from "@/components/ui/DialogBlur";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import manualPosition from "@/lib/system/trading/manual-position";
import planExit from "@/lib/system/trading/plan-exit";
import type { RuntimeHistoryPosition } from "@/lib/system/trading/types";
import tradePlan from "@/lib/system/utils/ui/trade-plan";

const GAIN = "#26a69a";
const LOSS = "#ef5350";

/** UTC, matching the chart's time axis. */
function time(ms: number): string {
  return `${new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}

/** The setting behind an exit rule's name, where one number says it all. */
function ruleValue(name: string, trading: RuntimeAccountTradingConfig): string | undefined {
  if (name === "Stop loss USDT") return `$${trading.stopLossUSDT ?? 50}`;
  if (name === "Stop loss %") return `${trading.stopLossPercent}%`;
  if (name === "Take profit %") return `${trading.takeProfitPercent}%`;
  if (name === "Exit on vPoint level") return `level ${trading.exitOnVPointAbsLevel}`;
  if (name === "Target-zone stop loss") return `${trading.volatilityTargetStopLossPercent}%`;
  return undefined;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Box sx={{ display: "grid", gap: 0.75 }}>
      <Box>
        <Typography fontWeight={700} variant="subtitle2">
          {title}
        </Typography>
        {hint && (
          <Typography color="text.secondary" variant="caption">
            {hint}
          </Typography>
        )}
      </Box>
      {children}
    </Box>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Typography color="text.secondary" component="div" sx={{ lineHeight: 1.2 }} variant="caption">
        {label}
      </Typography>
      <Typography component="div" fontWeight={600} sx={{ fontVariantNumeric: "tabular-nums" }} variant="body2">
        {children}
      </Typography>
    </Box>
  );
}

const FACTS_SX = { display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" } as const;

/**
 * Everything the engine holds about one open position: what it is, the
 * fixed exits of its plan, and the rules it runs under — its own, frozen at
 * a manual entry, or the account's Trading settings.
 */
export default function PositionDetailsDialog({
  position,
  accountName,
  accountTrading,
  decimals,
  now,
  onClose,
}: {
  position: RuntimeHistoryPosition;
  accountName: string;
  /** The account's Trading settings: the rules of a position without its own. */
  accountTrading: RuntimeAccountTradingConfig | undefined;
  decimals: number;
  /** Chart time, ms. */
  now: number;
  onClose: () => void;
}) {
  const price = (value: number | undefined) => (value === undefined ? "none" : value.toFixed(decimals));
  const net = position.pnl.netUsdt ?? 0;
  const plan = position.strategy.plan;
  const own = position.trading;
  const trading = own ?? accountTrading;
  const rules = trading ? manualPosition.config.activeExitRules(trading) : [];
  const averagingOn = trading?.enableWatchLogic === true;
  const { steps, executions = [] } = position.strategy.averaging;
  const waiting = steps.filter((step) => step.status === "RESERVED" || step.status === "UNRESERVED");

  return (
    <DialogBlur maxWidth="sm" onClose={onClose} open title={`${position.symbol} ${position.direction} position`}>
      <Box sx={{ display: "grid", gap: 2, p: 1 }}>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
          <Chip color={position.direction === "LONG" ? "success" : "error"} label={position.direction} size="small" />
          <Chip label={accountName} size="small" variant="outlined" />
          <Chip label={position.origin === "manual" ? "Opened by you" : "Opened automatically"} size="small" variant="outlined" />
          <Chip label={position.executionMode === "live" ? "LIVE" : "Sandbox"} size="small" variant="outlined" />
        </Box>

        <Section title="Position">
          <Box sx={FACTS_SX}>
            <Fact label="PnL at the last check">
              <Box component="span" sx={{ color: net > 0 ? GAIN : net < 0 ? LOSS : undefined }}>
                {net > 0 ? "+" : net < 0 ? "−" : ""}${Math.abs(net).toFixed(2)} ({(position.pnl.netPct ?? 0).toFixed(2)}%)
              </Box>
            </Fact>
            <Fact label="Entry price">{price(position.opened.price)}</Fact>
            <Fact label="Average entry">{price(position.exposure.averageEntryPrice)}</Fact>
            <Fact label="Margin × leverage">
              ${position.exposure.marginUsdt.toFixed(2)} × {position.exposure.leverage}
            </Fact>
            <Fact label="Size">${position.exposure.notionalUsdt.toFixed(2)}</Fact>
            <Fact label="Opened">
              {time(position.opened.t)} ({tradePlan.formatSpan(now - position.opened.t)} ago)
            </Fact>
          </Box>
          {(position.notes || position.opened.message) && (
            <Typography color="text.secondary" variant="caption">
              {position.notes || position.opened.message}
            </Typography>
          )}
        </Section>
        <Divider />

        <Section
          hint="Fixed exits saved on the position. The engine closes it at the first one reached. Change them with the move button on the drawing."
          title="Plan"
        >
          <Box sx={FACTS_SX}>
            <Fact label="Take profit">{price(plan?.tp)}</Fact>
            <Fact label="Stop loss">{price(plan?.sl)}</Fact>
            <Fact label="TP retrace line">
              {plan?.tpRetracePrice === undefined
                ? price(undefined)
                : `${price(plan.tpRetracePrice)} · ${plan.tpRetraceArmedAt === undefined ? "waits to be passed" : `armed ${time(plan.tpRetraceArmedAt)}`}`}
            </Fact>
            <Fact label="Timeout">
              {plan?.exp === undefined
                ? "none"
                : `${time(plan.exp)} (${plan.exp > now ? `${tradePlan.formatSpan(plan.exp - now)} left` : "due"})`}
            </Fact>
            <Fact label="Next volatility point">{plan?.vp === undefined ? "does not close it" : "closes it"}</Fact>
            {plan?.coins?.map((rule) => (
              <Fact key={planExit.coins.key(rule)} label="Closes when">
                {planExit.coins.describe(rule)}
              </Fact>
            ))}
          </Box>
        </Section>
        <Divider />

        <Section
          hint={
            own
              ? "This position has its own rules. Later changes to the account's Trading settings do not affect it. Change them with the pencil on the drawing."
              : "This position has no rules of its own: it follows the account's Trading settings as they are now. The pencil on the drawing gives it its own."
          }
          title={own ? "Rules: custom, saved on this position" : "Rules: the account's Trading settings"}
        >
          <Box sx={FACTS_SX}>
            <Fact label="Averaging">{averagingOn ? "On" : "Off"}</Fact>
            <Fact label="Averaging steps waiting">
              {waiting.length > 0
                ? `${waiting.length}, next at level ${waiting[0].level} ($${waiting[0].marginUsdt.toFixed(2)})`
                : "none"}
            </Fact>
            <Fact label="Averaging fills so far">{executions.length}</Fact>
          </Box>
          <Box>
            <Typography color="text.secondary" component="div" sx={{ mb: 0.5 }} variant="caption">
              Exit rules switched on
            </Typography>
            {rules.length === 0 ? (
              <Typography variant="body2">None. Only the plan above, or you, closes this position.</Typography>
            ) : (
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
                {rules.map((name) => {
                  const value = trading && ruleValue(name, trading);
                  return <Chip key={name} label={value ? `${name}: ${value}` : name} size="small" variant="outlined" />;
                })}
              </Box>
            )}
          </Box>
        </Section>
      </Box>
    </DialogBlur>
  );
}
