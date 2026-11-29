"use client";

import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { Accordion, AccordionDetails, AccordionSummary, Stack, Typography } from "@mui/material";
import type { Dispatch, SetStateAction } from "react";

import SettingsGroup from "@/components/settings/Components/SettingsGroup";
import ExitStrategyReference from "@/components/settings/Trading/ExitStrategyReference";
import { AveragingSection } from "@/components/settings/Trading/TradingAccountSettings/AveragingSection";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import manualPosition from "@/lib/system/trading/manual-position";

/**
 * Optional additions to a manual position's plan: averaging and the exit
 * rules. Every rule starts at its "off" value; the operator turns on the
 * ones they want. They are the same editors as Settings → Trading, working
 * on a config saved on the position — the account's settings are never
 * changed from here.
 */
export default function ManualRulesEditor({
  trading,
  movePct,
  onChange,
}: {
  trading: RuntimeAccountTradingConfig;
  /** Engine's vPoint move threshold — the default adverse-drift reference. */
  movePct: number;
  onChange: Dispatch<SetStateAction<RuntimeAccountTradingConfig>>;
}) {
  const exitRules = manualPosition.config.activeExitRules(trading);

  return (
    <Accordion disableGutters variant="outlined">
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack>
          <Typography fontWeight={700} variant="subtitle2">
            Extra rules (optional): averaging {trading.enableWatchLogic === true ? "on" : "off"} ·{" "}
            {exitRules.length === 0 ? "no exit rules" : exitRules.join(", ")}
          </Typography>
          <Typography color="text.secondary" variant="caption">
            Everything starts off: the position runs on the plan above alone. Turn on only what you want added.
          </Typography>
        </Stack>
      </AccordionSummary>
      <AccordionDetails>
        <Stack gap={3}>
          <AveragingSection setTradingConfig={onChange} tradingConfig={trading} />
          <SettingsGroup title="Exit rules">
            <Stack gap={1.5}>
              <Typography color="text.secondary" variant="body2">
                Each rule below is off until you give it a value or switch it on, and applies to this position only. They
                work as in automatic trading. Take profit % only fires after a counter volatility point forms or through
                SL+; for a fixed target use the plan&apos;s take profit price.
              </Typography>
              <ExitStrategyReference defaultAdverseDriftPct={movePct} setTradingConfig={onChange} tradingConfig={trading} />
            </Stack>
          </SettingsGroup>
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}
