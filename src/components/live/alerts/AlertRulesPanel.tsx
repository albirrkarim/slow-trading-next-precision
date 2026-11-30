"use client";

import AddIcon from "@mui/icons-material/Add";
import { Box, Button, Chip, Typography } from "@mui/material";

import alertRules from "@/lib/system/alerts/rules";
import type { ManualAlertRule } from "@/lib/system/alerts/types";

import CoinPicker from "../CoinPicker";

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
 * The rules of one coin. Any coin can be picked; a chip per charted coin and
 * per coin with rules switches to it in one click.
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
  /** Coins on the page's charts; always offered as chips. */
  charted: string[];
  /** Suggestions for the coin picker and for copying a rule. */
  coins: string[];
  alerts: AlertsApi;
  onCoinChange: (coin: string) => void;
}) {
  const { draft, saved } = alerts;
  if (!draft) return null;

  const counts = new Map<string, number>();
  for (const rule of draft.rules) counts.set(rule.symbol, (counts.get(rule.symbol) ?? 0) + 1);
  // Charted coins first, then other coins with rules, then a coin picked from the list.
  const withRules = [...new Set([...charted, ...[...counts.keys()].sort(), coin])];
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
        <AlertTitle info="A rule watches one coin and sends you a message when its checks turn true. It never opens, changes or closes a trade. Pick any coin to see or add its rules; the chips are the charted coins and the coins with rules, with how many rules each has.">
          Rules
        </AlertTitle>
        <CoinPicker onChange={onCoinChange} options={copyTargets} value={coin} />
        <Box sx={{ flex: 1 }} />
        <Button onClick={() => add(alertRules.create(coin))} size="small" startIcon={<AddIcon />} variant="outlined">
          Add a rule for {coin}
        </Button>
      </Box>
      <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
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
