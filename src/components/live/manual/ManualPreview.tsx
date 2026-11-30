"use client";

import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { Alert, Box, Paper, Tooltip, Typography } from "@mui/material";
import type { ReactNode } from "react";

import type { ManualTradeEstimate } from "@/lib/system/utils/ui/manual-trade";

import { AlertHelp, AlertTitle } from "../alerts/AlertHelp";

const GAIN = "#26a69a";
const LOSS = "#ef5350";
const STOP_LABEL = { stopLossPercent: "SL %", stopLossUSDT: "SL USDT" } as const;

/** "$12.34", with a leading sign for results. */
export function usd(value: number, signed = false): string {
  const sign = !signed || value === 0 ? "" : value > 0 ? "+" : "−";
  return `${sign}$${Math.abs(value).toFixed(2)}`;
}

/** The right-hand card of the entry and edit forms: a title, its "i", and what follows. */
export function PreviewCard({ title, info, children }: { title: string; info: string; children: ReactNode }) {
  return (
    <Paper sx={{ borderRadius: 1, display: "grid", gap: 1.5, p: 2 }} variant="outlined">
      <Box sx={{ alignItems: "center", display: "flex", justifyContent: "space-between" }}>
        <Typography fontWeight={700} variant="subtitle1">
          {title}
        </Typography>
        <Tooltip arrow title={info}>
          <InfoOutlinedIcon aria-label={`About: ${title}`} color="action" fontSize="small" />
        </Tooltip>
      </Box>
      {children}
    </Paper>
  );
}

export function PreviewSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      <AlertTitle variant="overline">{title}</AlertTitle>
      {children}
    </Box>
  );
}

export function PreviewRow({ label, value, color, hint }: { label: string; value: ReactNode; color?: string; hint?: string }) {
  return (
    <Box sx={{ alignItems: "center", display: "flex", gap: 1, justifyContent: "space-between" }}>
      <Box sx={{ alignItems: "center", display: "flex", gap: 0.25 }}>
        <Typography color="text.secondary" variant="body2">
          {label}
        </Typography>
        {hint && <AlertHelp info={hint} />}
      </Box>
      <Typography fontWeight={600} sx={{ color, fontVariantNumeric: "tabular-nums", textAlign: "right" }} variant="body2">
        {value}
      </Typography>
    </Box>
  );
}

/**
 * The money rows of one trade: size, fees, the result at the take profit,
 * the TP retrace line and the stop loss, reward to risk and liquidation.
 */
export function TradeFigures({
  title,
  estimate,
  decimals,
  retraceHint,
}: {
  title: string;
  estimate: ManualTradeEstimate;
  decimals: number;
  /** How the retrace line's row is explained: it differs before and after opening. */
  retraceHint: string;
}) {
  const price = (value: number) => value.toFixed(decimals);
  return (
    <PreviewSection title={title}>
      <PreviewRow label="Position size" value={`${usd(estimate.notionalUsdt)} · ${estimate.quantity.toPrecision(5)} coins`} />
      <PreviewRow label="Fees, entry + exit" value={usd(estimate.feesUsdt)} />
      {estimate.tpUsdt !== undefined && <PreviewRow color={GAIN} label="At take profit" value={usd(estimate.tpUsdt, true)} />}
      {estimate.retrace && (
        <PreviewRow
          color={estimate.retrace.usdt >= 0 ? GAIN : LOSS}
          hint={retraceHint}
          label={`At TP retrace line, ${price(estimate.retrace.price)}`}
          value={usd(estimate.retrace.usdt, true)}
        />
      )}
      {estimate.slUsdt !== undefined && <PreviewRow color={LOSS} label="At stop loss" value={usd(estimate.slUsdt, true)} />}
      {estimate.rr !== undefined && (
        <PreviewRow hint="Profit at TP divided by loss at SL" label="Reward to risk" value={`${estimate.rr.toFixed(2)}R`} />
      )}
      {estimate.liquidation !== undefined && (
        <PreviewRow
          hint="Where an isolated position loses its whole margin; the exchange liquidates slightly earlier"
          label="Liquidation, approx."
          value={price(estimate.liquidation)}
        />
      )}
      {estimate.earlierStop && (
        <Alert severity="warning" sx={{ mt: 0.5 }}>
          {STOP_LABEL[estimate.earlierStop.rule]} closes this trade at about {price(estimate.earlierStop.price)} (
          {usd(estimate.earlierStop.usdt, true)}), before your SL line. Move the SL closer or relax that rule.
        </Alert>
      )}
    </PreviewSection>
  );
}
