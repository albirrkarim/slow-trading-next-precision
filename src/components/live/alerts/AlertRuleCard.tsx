"use client";

import AddIcon from "@mui/icons-material/Add";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import {
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  InputBase,
  ListSubheader,
  Menu,
  MenuItem,
  Paper,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useState } from "react";

import type { FeatureIndicatorConfig } from "@/lib/features/indicators";
import alertMessage from "@/lib/system/alerts/message";
import alertRules from "@/lib/system/alerts/rules";
import type { ManualAlertConditionResult, ManualAlertRule, ManualAlertRuleStatus } from "@/lib/system/alerts/types";

import AlertConditionRow, { newCondition } from "./AlertConditionRow";
import { AlertTitle } from "./AlertHelp";
import AlertPlanFields from "./AlertPlanFields";
import { relativeTime } from "./time";

type Tone = "default" | "success" | "error" | "warning";

const ACCENT: Record<Tone, string> = {
  default: "divider",
  error: "error.main",
  success: "success.main",
  warning: "warning.main",
};

/** The rule's state in a few words, with the tone of its chip and accent. */
function stateOf(rule: ManualAlertRule, status: ManualAlertRuleStatus | undefined): { label: string; tone: Tone } {
  if (!rule.on) return { label: "Off", tone: "default" };
  if (rule.if.length === 0) return { label: "No checks", tone: "warning" };
  if (!status) return { label: "Not checked yet", tone: "default" };
  if (status.error) return { label: "Check failed", tone: "error" };
  return status.evaluation?.met ? { label: "True now", tone: "success" } : { label: "Not true now", tone: "default" };
}

/** The rule's checks as one sentence, e.g. "price above EMA 4h · 200 and …". */
function summary(rule: ManualAlertRule, list: FeatureIndicatorConfig[]): string {
  if (rule.if.length === 0) return "No checks yet, so this rule never alerts.";
  const checks = rule.if.map((condition) => alertRules.describe.condition(condition, list));
  return `Alerts when ${checks.join(rule.when === "all" ? " and " : " or ")}.`;
}

/** When the saved rule was last checked and what it would send. */
function LastCheck({
  rule,
  status,
  edited,
}: {
  rule: ManualAlertRule;
  status: ManualAlertRuleStatus | undefined;
  edited: boolean;
}) {
  if (!rule.on || !status) {
    return (
      <Typography color="text.secondary" variant="caption">
        {rule.on ? "Not checked yet. Save, and it is checked right away and then every minute." : "Off: not checked."}
      </Typography>
    );
  }
  if (status.error) {
    return (
      <Typography color="error" variant="caption">
        Could not be checked: {status.error}
      </Typography>
    );
  }
  return (
    <Typography color="text.secondary" variant="caption">
      Checked {relativeTime(status.t)}
      {status.price !== undefined && ` at price ${alertMessage.formatPrice(status.price)}`}
      {status.firedAt ? ` · last alert ${relativeTime(status.firedAt)}` : " · no alert sent yet"}
      {status.plan && ` · would suggest ${alertMessage.describePlan(status.plan)}`}
      {edited && " · this is the saved version; your edits are not saved yet"}
    </Typography>
  );
}

/** Copies the rule to a coin: the same one (a duplicate) or another. */
function CopyMenu({ coin, coins, onCopy }: { coin: string; coins: string[]; onCopy: (coin: string) => void }) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  return (
    <>
      <Tooltip arrow title="Copy this rule, to this coin or another">
        <IconButton onClick={(event) => setAnchorEl(event.currentTarget)} size="small">
          <ContentCopyIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchorEl} onClose={() => setAnchorEl(null)} open={Boolean(anchorEl)}>
        <ListSubheader sx={{ lineHeight: "32px" }}>Copy this rule to</ListSubheader>
        {[coin, ...coins.filter((item) => item !== coin)].map((item) => (
          <MenuItem
            dense
            key={item}
            onClick={() => {
              onCopy(item);
              setAnchorEl(null);
            }}
          >
            {item === coin ? `${item} (duplicate)` : item}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

/**
 * One alert rule. The header carries its name, state and switches; a
 * collapsed card adds its checks as one sentence, an expanded one edits the
 * checks, the suggested plan and the cooldown.
 */
export default function AlertRuleCard({
  rule,
  list,
  status,
  results,
  edited,
  defaultOpen,
  coins,
  onChange,
  onCopy,
  onRemove,
}: {
  rule: ManualAlertRule;
  /** The alert indicator list the rule picks from. */
  list: FeatureIndicatorConfig[];
  /** Latest check of the saved rule. */
  status: ManualAlertRuleStatus | undefined;
  /** Per-check results, aligned with `rule.if`; undefined once the checks were edited. */
  results: ManualAlertConditionResult[] | undefined;
  /** The checks differ from the saved rule, so `status` is about the saved version. */
  edited: boolean;
  defaultOpen: boolean;
  /** Coins the rule can be copied to. */
  coins: string[];
  onChange: (rule: ManualAlertRule) => void;
  onCopy: (coin: string) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const state = stateOf(rule, status);
  const setCondition = (index: number, next: ManualAlertRule["if"][number] | null) =>
    onChange({
      ...rule,
      if: next ? rule.if.map((item, i) => (i === index ? next : item)) : rule.if.filter((_, i) => i !== index),
    });

  return (
    <Paper
      sx={{ borderLeft: 3, borderLeftColor: ACCENT[state.tone], display: "grid", gap: 1.25, opacity: rule.on ? 1 : 0.72, px: 1.5, py: 1.25 }}
      variant="outlined"
    >
      <Box sx={{ alignItems: "center", display: "flex", gap: 0.5 }}>
        <InputBase
          inputProps={{ "aria-label": "Rule name" }}
          onChange={(event) => onChange({ ...rule, name: event.target.value })}
          placeholder="Rule name"
          sx={{
            borderBottom: "1px dashed transparent",
            flex: 1,
            fontWeight: 700,
            minWidth: 0,
            "&:hover, &.Mui-focused": { borderBottomColor: "divider" },
          }}
          value={rule.name}
        />
        <Chip color={state.tone} label={state.label} size="small" variant={state.tone === "default" ? "outlined" : "filled"} />
        <Tooltip arrow title={rule.on ? "On: checked every minute. Switch off to keep the rule without checking it." : "Off: not checked."}>
          <Switch checked={rule.on} onChange={(_, on) => onChange({ ...rule, on })} size="small" />
        </Tooltip>
        <CopyMenu coin={rule.symbol} coins={coins} onCopy={onCopy} />
        <Tooltip arrow title="Delete this rule">
          <IconButton onClick={onRemove} size="small">
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip arrow title={open ? "Collapse" : "Edit this rule"}>
          <IconButton onClick={() => setOpen(!open)} size="small">
            {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      </Box>

      {!open && <Typography variant="body2">{summary(rule, list)}</Typography>}

      {open && (
        <>
          <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
            <AlertTitle
              info="A rule alerts at the moment its checks turn true, once. It can alert again only after they have turned false and true again, and after its cooldown. A check without a reading counts as not true."
              variant="overline"
            >
              Alert when
            </AlertTitle>
            <TextField
              onChange={(event) => onChange({ ...rule, when: event.target.value as "all" | "any" })}
              select
              size="small"
              sx={{ width: 150 }}
              value={rule.when}
            >
              <MenuItem value="all">all of these</MenuItem>
              <MenuItem value="any">any of these</MenuItem>
            </TextField>
            <Typography color="text.secondary" variant="body2">
              {rule.when === "all" ? "are true together" : "is true"}
            </Typography>
          </Box>
          {rule.if.length > 0 && (
            <Box sx={{ display: "grid", gap: 1.75 }}>
              {rule.if.map((condition, index) => (
                <AlertConditionRow
                  condition={condition}
                  key={index}
                  list={list}
                  onChange={(next) => setCondition(index, next)}
                  onRemove={() => setCondition(index, null)}
                  result={results?.[index]}
                />
              ))}
            </Box>
          )}
          <Box sx={{ pl: 3 }}>
            <Button
              onClick={() =>
                onChange({
                  ...rule,
                  if: [...rule.if, newCondition(list.some((item) => item.type === "supertrend") ? "trend" : "price", list)],
                })
              }
              size="small"
              startIcon={<AddIcon />}
            >
              Add a check
            </Button>
          </Box>

          <Divider />
          <Box sx={{ display: "grid", gap: 1 }}>
            <AlertTitle
              info="Optional. The alert message then carries this trade idea, with a link that draws it on the chart. You still open the trade yourself. A target that ends up on the wrong side of the price when the alert fires is left out."
              variant="overline"
            >
              Suggested plan
            </AlertTitle>
            <AlertPlanFields list={list} onChange={(plan) => onChange({ ...rule, plan })} plan={rule.plan} />
          </Box>
          <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
            <AlertTitle
              info="After an alert, the rule stays quiet for this many minutes even if it turns true again. Use 0 for no quiet time."
              variant="overline"
            >
              Cooldown
            </AlertTitle>
            <TextField
              onChange={(event) => onChange({ ...rule, cooldownM: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
              size="small"
              slotProps={{ htmlInput: { "aria-label": "Cooldown, minutes", inputMode: "numeric" } }}
              sx={{ width: 96 }}
              value={rule.cooldownM}
            />
            <Typography color="text.secondary" variant="body2">
              minutes
            </Typography>
          </Box>
          <Divider />
        </>
      )}
      <LastCheck edited={edited} rule={rule} status={status} />
    </Paper>
  );
}
