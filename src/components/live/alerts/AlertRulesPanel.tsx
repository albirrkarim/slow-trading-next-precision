"use client";

import AddIcon from "@mui/icons-material/Add";
import { Box, Button, Chip, Typography } from "@mui/material";

import alertRules from "@/lib/system/alerts/rules";
import type { ManualAlertRule } from "@/lib/system/alerts/types";

import { AlertTitle } from "./AlertHelp";
import AlertRuleCard from "./AlertRuleCard";
import type { AlertsApi } from "./useAlerts";

/** Above this many rules a coin's cards start collapsed, so the list stays scannable. */
const OPEN_UP_TO = 2;

/** The rule's name for its copy: "… copy" on the same coin, the coin swapped on another. */
function copyName(rule: ManualAlertRule, coin: string): string {
  if (coin === rule.symbol) return `${rule.name} copy`;
  return rule.name.startsWith(rule.symbol) ? `${coin}${rule.name.slice(rule.symbol.length)}` : rule.name;
}

/**
 * The rules of one coin, with a chip per coin that has rules so any coin's
 * rules can be edited from any chart.
 */
export default function AlertRulesPanel({
  coin,
  charted,
  coins,
  alerts,
  onCoinChange,
}: {
  /** Coin whose rules are shown. */
  coin: string;
  /** Coin of the chart the dialog was opened from; always offered. */
  charted: string;
  /** Coins a rule can be copied to, besides the ones that already have rules. */
  coins: string[];
  alerts: AlertsApi;
  onCoinChange: (coin: string) => void;
}) {
  const { draft, saved } = alerts;
  if (!draft) return null;

  const counts = new Map<string, number>();
  for (const rule of draft.rules) counts.set(rule.symbol, (counts.get(rule.symbol) ?? 0) + 1);
  const withRules = [charted, ...[...counts.keys()].filter((symbol) => symbol !== charted).sort()];
  const copyTargets = [...new Set([...withRules, ...coins])];
  const rules = draft.rules.filter((rule) => rule.symbol === coin);
  const setRule = (id: string, next: ManualAlertRule | null) =>
    alerts.change((current) => ({
      ...current,
      rules: next ? current.rules.map((rule) => (rule.id === id ? next : rule)) : current.rules.filter((rule) => rule.id !== id),
    }));
  const add = (rule: ManualAlertRule) => alerts.change((current) => ({ ...current, rules: [...current.rules, rule] }));

  return (
    <Box sx={{ display: "grid", gap: 1.25 }}>
      <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
        <AlertTitle info="A rule watches one coin and sends you a message when its checks turn true. It never opens, changes or closes a trade. Pick a coin to see its rules; the number is how many it has.">
          Rules
        </AlertTitle>
        {withRules.map((symbol) => (
          <Chip
            color={symbol === coin ? "primary" : "default"}
            key={symbol}
            label={`${symbol} · ${counts.get(symbol) ?? 0}`}
            onClick={() => onCoinChange(symbol)}
            size="small"
            variant={symbol === coin ? "filled" : "outlined"}
          />
        ))}
        <Box sx={{ flex: 1 }} />
        <Button onClick={() => add(alertRules.create(coin))} size="small" startIcon={<AddIcon />} variant="outlined">
          Add a rule for {coin}
        </Button>
      </Box>
      {rules.length === 0 && (
        <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, borderStyle: "dashed", px: 2, py: 3, textAlign: "center" }}>
          <Typography color="text.secondary" variant="body2">
            No rules for {coin} yet. Add one, or copy a rule from another coin with its copy button.
          </Typography>
        </Box>
      )}
      {rules.map((rule) => {
        const status = alerts.status.rules[rule.id];
        // Results line up with the rows only while the checks are the saved ones.
        const savedRule = saved?.rules.find((item) => item.id === rule.id);
        const same = Boolean(savedRule) && JSON.stringify(savedRule?.if) === JSON.stringify(rule.if);
        return (
          <AlertRuleCard
            coins={copyTargets}
            defaultOpen={rules.length <= OPEN_UP_TO || rule.if.length === 0}
            edited={!same && Boolean(status)}
            key={rule.id}
            list={draft.indicators}
            onChange={(next) => setRule(rule.id, next)}
            onCopy={(target) => add({ ...rule, id: alertRules.create(target).id, name: copyName(rule, target), symbol: target })}
            onRemove={() => setRule(rule.id, null)}
            results={same ? status?.evaluation?.parts : undefined}
            rule={rule}
            status={status}
          />
        );
      })}
    </Box>
  );
}
