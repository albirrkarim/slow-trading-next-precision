"use client";

import { Alert, Box, CircularProgress, Typography } from "@mui/material";
import type { ReactNode } from "react";

import type { RuntimeManualOpenOutcome } from "@/lib/precision/monitoring/manual";
import type { ManualTradeEstimate } from "@/lib/system/utils/ui/manual-trade";

const GAIN = "#26a69a";
const LOSS = "#ef5350";

/** "$12.34", with a leading sign for results. */
function usd(value: number, signed = false): string {
  const sign = !signed || value === 0 ? "" : value > 0 ? "+" : "−";
  return `${sign}$${Math.abs(value).toFixed(2)}`;
}

function Row({ label, value, color, hint }: { label: string; value: ReactNode; color?: string; hint?: string }) {
  return (
    <Box sx={{ alignItems: "baseline", display: "flex", gap: 1, justifyContent: "space-between" }}>
      <Typography color="text.secondary" title={hint} variant="body2">
        {label}
      </Typography>
      <Typography fontWeight={600} sx={{ color, fontVariantNumeric: "tabular-nums", textAlign: "right" }} variant="body2">
        {value}
      </Typography>
    </Box>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      <Typography fontWeight={700} variant="subtitle2">
        {title}
      </Typography>
      {children}
    </Box>
  );
}

const STOP_LABEL = { stopLossPercent: "SL %", stopLossUSDT: "SL USDT" } as const;

/**
 * What the trade is worth in money, and what the engine says it would do
 * with it right now: accepted or refused, and the account after entry.
 */
export default function ManualTradeSummary({
  estimate,
  outcome,
  checking,
  decimals,
  armed = false,
}: {
  /** An entry armed for later: the engine is asked when it triggers, not now. */
  armed?: boolean;
  estimate: ManualTradeEstimate | undefined;
  /** The engine's dry-run answer; null until the first one arrives. */
  outcome: RuntimeManualOpenOutcome | null;
  checking: boolean;
  decimals: number;
}) {
  const engine = outcome?.estimate;
  const price = (value: number) => value.toFixed(decimals);

  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      {armed && (
        <Alert severity="info">
          The figures below assume a fill at your entry price. The engine checks balance, the open-position limit, the
          daily PnL stop and Black Swan when the entry triggers; if it refuses, you get a message with the reason.
        </Alert>
      )}
      {outcome?.blockReason && <Alert severity="error">{outcome.blockReason}</Alert>}
      {outcome && !outcome.blockReason && <Alert severity="success">The engine would accept this entry now.</Alert>}
      {!outcome && !armed && (
        <Alert icon={<CircularProgress size={16} />} severity="info">
          Asking the engine…
        </Alert>
      )}

      {estimate && (
        <Section title="This trade">
          <Row label="Position size" value={`${usd(estimate.notionalUsdt)} · ${estimate.quantity.toPrecision(5)} coins`} />
          <Row label="Fees, entry + exit" value={usd(estimate.feesUsdt)} />
          {estimate.tpUsdt !== undefined && <Row color={GAIN} label="At take profit" value={usd(estimate.tpUsdt, true)} />}
          {estimate.slUsdt !== undefined && <Row color={LOSS} label="At stop loss" value={usd(estimate.slUsdt, true)} />}
          {estimate.rr !== undefined && (
            <Row hint="Profit at TP divided by loss at SL" label="Reward to risk" value={`${estimate.rr.toFixed(2)}R`} />
          )}
          {estimate.liquidation !== undefined && (
            <Row
              hint="Where an isolated position loses its whole margin; the exchange liquidates slightly earlier"
              label="Liquidation, approx."
              value={price(estimate.liquidation)}
            />
          )}
          {estimate.earlierStop && (
            <Alert severity="warning" sx={{ mt: 0.5 }}>
              {STOP_LABEL[estimate.earlierStop.rule]} closes this trade at about {price(estimate.earlierStop.price)} (
              {usd(estimate.earlierStop.usdt, true)}), before your SL line. Move the SL closer or relax that rule below.
            </Alert>
          )}
        </Section>
      )}

      {engine && (
        <Section title="Account after entry">
          <Row label="Fill price now" value={price(engine.markPrice)} />
          <Row
            hint="What the engine will actually commit; it can be lower than you typed when the balance or reserve does not fit"
            label="Margin locked"
            value={`${usd(engine.marginUsdt)} × ${engine.leverage}`}
          />
          <Row hint="Kept aside for this position's averaging steps" label="Averaging reserve" value={usd(engine.reserveUsdt)} />
          <Row label="Spendable" value={`${usd(engine.spendableUsdt)} → ${usd(engine.spendableAfterUsdt)}`} />
          <Row hint="The volatility point the averaging ladder starts from" label="Averaging starts at level" value={engine.vPoint.lvl} />
        </Section>
      )}
      {checking && outcome && (
        <Typography color="text.secondary" variant="caption">
          Updating…
        </Typography>
      )}
    </Box>
  );
}
