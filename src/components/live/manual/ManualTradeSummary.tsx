"use client";

import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ScheduleIcon from "@mui/icons-material/Schedule";
import { Alert, Box, CircularProgress, Typography } from "@mui/material";
import type { ReactNode } from "react";

import type { RuntimeManualOpenOutcome } from "@/lib/precision/monitoring/manual";
import type { ManualTradeEstimate } from "@/lib/system/utils/ui/manual-trade";

import { PreviewCard, PreviewRow, PreviewSection, TradeFigures, usd } from "./ManualPreview";

/** The engine's answer in one line: an icon and a few words. */
function Status({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <Box sx={{ alignItems: "center", display: "flex", gap: 0.75 }}>
      {icon}
      <Typography variant="body2">{children}</Typography>
    </Box>
  );
}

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
  children,
}: {
  /** An entry armed for later: the engine is asked when it triggers, not now. */
  armed?: boolean;
  estimate: ManualTradeEstimate | undefined;
  /** The engine's dry-run answer; null until the first one arrives. */
  outcome: RuntimeManualOpenOutcome | null;
  checking: boolean;
  decimals: number;
  /** Warnings about this trade, shown at the end of the panel. */
  children?: ReactNode;
}) {
  const engine = outcome?.estimate;
  const price = (value: number) => value.toFixed(decimals);

  return (
    <PreviewCard
      info={
        armed
          ? "The figures assume a fill at your entry price. The engine checks balance, the open-position limit, the daily PnL stop and Black Swan when the entry triggers; if it refuses, you get a message with the reason."
          : "The engine's own answer for this entry right now, asked again as you change the form. It recalculates price, quantity, fees and reserve at execution."
      }
      title="Trade preview"
    >
      {armed && <Status icon={<ScheduleIcon color="info" fontSize="small" />}>The engine checks it when it triggers</Status>}
      {outcome?.blockReason && <Alert severity="error">{outcome.blockReason}</Alert>}
      {outcome && !outcome.blockReason && (
        <Status icon={<CheckCircleOutlineIcon color="success" fontSize="small" />}>
          The engine would accept this entry now{checking && " · updating…"}
        </Status>
      )}
      {!outcome && !armed && <Status icon={<CircularProgress size={16} />}>Asking the engine…</Status>}

      {estimate && (
        <TradeFigures
          decimals={decimals}
          estimate={estimate}
          retraceHint="Where the TP retrace line will sit, measured from the fill price, and the result of closing there. It only closes after the price has been past it."
          title="This trade"
        />
      )}

      {engine && (
        <PreviewSection title="Account after entry">
          <PreviewRow label="Fill price now" value={price(engine.markPrice)} />
          <PreviewRow
            hint="What the engine will actually commit; it can be lower than you typed when the balance or reserve does not fit"
            label="Margin locked"
            value={`${usd(engine.marginUsdt)} × ${engine.leverage}`}
          />
          <PreviewRow hint="Kept aside for this position's averaging steps" label="Averaging reserve" value={usd(engine.reserveUsdt)} />
          <PreviewRow label="Spendable" value={`${usd(engine.spendableUsdt)} → ${usd(engine.spendableAfterUsdt)}`} />
          <PreviewRow hint="The volatility point the averaging ladder starts from" label="Averaging starts at level" value={engine.vPoint.lvl} />
        </PreviewSection>
      )}
      {children}
    </PreviewCard>
  );
}
