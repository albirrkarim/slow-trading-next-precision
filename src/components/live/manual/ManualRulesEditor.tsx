"use client";

import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { Accordion, AccordionDetails, AccordionSummary, Box, Stack, Typography } from "@mui/material";
import type { Dispatch, SetStateAction } from "react";

import SettingsGroup from "@/components/settings/Components/SettingsGroup";
import ExitStrategyReference from "@/components/settings/Trading/ExitStrategyReference";
import { AveragingSection } from "@/components/settings/Trading/TradingAccountSettings/AveragingSection";
import type { RuntimeAccountTradingConfig } from "@/lib/system/runtime";
import manualPosition from "@/lib/system/trading/manual-position";

import { AlertTitle } from "../alerts/AlertHelp";

const ENTRY_INFO =
  "Optional. Everything starts off: the position runs on the plan above alone. Turn on only what you want added. The rules are saved on this position; the account's Trading settings are not changed.";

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
  info = ENTRY_INFO,
  defaultExpanded = false,
}: {
  /** What the "?" beside the heading says; the entry form's wording unless given. */
  info?: string;
  defaultExpanded?: boolean;
  trading: RuntimeAccountTradingConfig;
  /** Engine's vPoint move threshold — the default adverse-drift reference. */
  movePct: number;
  onChange: Dispatch<SetStateAction<RuntimeAccountTradingConfig>>;
}) {
  const exitRules = manualPosition.config.activeExitRules(trading);

  return (
    <Accordion defaultExpanded={defaultExpanded} disableGutters variant="outlined">
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Box sx={{ alignItems: "center", display: "flex", flex: 1, gap: 1, justifyContent: "space-between", minWidth: 0 }}>
          {/* The "?" explains; only the rest of the row opens the section. */}
          <Box onClick={(event) => event.stopPropagation()} sx={{ flexShrink: 0 }}>
            <AlertTitle info={info} variant="overline">
              Extra rules
            </AlertTitle>
          </Box>
          <Typography color="text.secondary" noWrap variant="caption">
            averaging {trading.enableWatchLogic === true ? "on" : "off"} ·{" "}
            {exitRules.length === 0 ? "no exit rules" : exitRules.join(", ")}
          </Typography>
        </Box>
      </AccordionSummary>
      <AccordionDetails>
        <Stack gap={3}>
          <AveragingSection setTradingConfig={onChange} tradingConfig={trading} />
          <SettingsGroup
            info="Each rule is off until you give it a value or switch it on, and applies to this position only. They work as in automatic trading, and the engine reads them on its next check. Take profit % only fires after a counter volatility point forms or through SL+; for a fixed target use the plan's take profit price."
            title="Exit rules"
          >
            <ExitStrategyReference defaultAdverseDriftPct={movePct} setTradingConfig={onChange} tradingConfig={trading} />
          </SettingsGroup>
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}
