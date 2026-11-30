"use client";

import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CloseIcon from "@mui/icons-material/Close";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import { Box, IconButton, MenuItem, TextField, Tooltip, Typography } from "@mui/material";
import { useState } from "react";

import type { FeatureIndicatorConfig } from "@/lib/features/indicators";
import alertRules from "@/lib/system/alerts/rules";
import type { ManualAlertCandleTf, ManualAlertCondition, ManualAlertConditionResult } from "@/lib/system/alerts/types";

import { AlertHelp } from "./AlertHelp";
import AlertLevelField from "./AlertLevelField";

type Kind = ManualAlertCondition["k"];

/** Each kind of check: its name in the list and what it means. */
const KIND: Record<Kind, { label: string; info: string }> = {
  candle: {
    info: "True when the latest closed candle on the chosen timeframe moved at least this much from its open to its close (the body; wicks are ignored), up, down, or either way. It is judged once the candle closes, so a 5m candle notifies within about a minute of closing.",
    label: "Candle size",
  },
  price: {
    info: "True while the price is above (or below) a level from your alert indicators: an EMA, a Supertrend line, or a VWAP. For a VWAP you can pick a band a number of standard deviations (σ) away from it.",
    label: "Price vs level",
  },
  trend: {
    info: "True while the chosen Supertrend points up (or down). It reads closed candles on the indicator's own timeframe, whatever the chart is showing.",
    label: "Supertrend direction",
  },
  vmove: {
    info: "The ↑ and ↓ numbers on the chart's newest volatility point: the largest rise or drop of the price away from that point since it formed, as a percent of the point's price. They only grow, and restart at 0 when a new point forms.",
    label: "Move since volatility point",
  },
  vnew: {
    info: "True once for each new volatility point of the coin: on the check that first sees it, within about a minute of the point being confirmed (after the price has pulled back by the retrace percent, so not at the exact top or bottom). Side limits it to tops or to bottoms; a level skips points below it. A point that was already there when the rule was added does not count.",
    label: "New volatility point",
  },
  vpoint: {
    info: "True while the coin's latest volatility point is at this level or beyond. The level counts points in a row in the same direction (T3 is the third top in a row). Side limits it to tops or to bottoms.",
    label: "Volatility point level",
  },
  volume: {
    info: "True when the latest closed candle on the chosen timeframe traded at least this many times the average volume of the 20 candles before it: a volume spike.",
    label: "Volume spike",
  },
};
const KINDS: Kind[] = ["price", "trend", "vnew", "vpoint", "vmove", "candle", "volume"];

/** Fields that share the row's free width without collapsing. */
const GROW = { flex: 1, minWidth: 130 } as const;

/** A sensible starting condition of each kind for the given indicator list. */
export function newCondition(kind: Kind, list: FeatureIndicatorConfig[]): ManualAlertCondition {
  if (kind === "trend") {
    return { ind: list.find((item) => item.type === "supertrend")?.id ?? "", is: "up", k: "trend" };
  }
  if (kind === "price") return { ind: list.find((item) => item.type !== "supertrend")?.id ?? list[0]?.id ?? "", k: "price", op: "above" };
  if (kind === "vmove") return { dir: "down", k: "vmove", op: "gte", pct: 2 };
  if (kind === "candle") return { dir: "any", k: "candle", pct: 1.5, tf: "5m" };
  if (kind === "volume") return { k: "volume", tf: "5m", x: 3 };
  if (kind === "vnew") return { k: "vnew" };
  return { k: "vpoint", min: 3 };
}

/** A number ≥ 0 that can be typed freely ("1." on the way to "1.5"). */
function AlertPercentField({
  value,
  onChange,
  label = "%",
}: {
  value: number;
  onChange: (pct: number) => void;
  label?: string;
}) {
  const [text, setText] = useState(String(value));
  return (
    <TextField
      label={label}
      onChange={(event) => {
        setText(event.target.value);
        const pct = Number(event.target.value);
        if (event.target.value.trim() && Number.isFinite(pct) && pct >= 0) onChange(pct);
      }}
      size="small"
      slotProps={{ htmlInput: { inputMode: "decimal" } }}
      sx={{ width: 84 }}
      value={text}
    />
  );
}

/** How this check came out on the server's latest check of the saved rule. */
function ResultIcon({ result }: { result: ManualAlertConditionResult | undefined }) {
  if (!result) return <Box sx={{ flexShrink: 0, width: 20 }} />;
  const [title, icon] =
    result.met === undefined
      ? ["No reading yet: the indicator is still warming up, or the coin has no volatility point.", <HourglassEmptyIcon color="disabled" fontSize="small" key="wait" />]
      : result.met
        ? ["True at the last check.", <CheckCircleIcon color="success" fontSize="small" key="yes" />]
        : ["Not true at the last check.", <RadioButtonUncheckedIcon color="disabled" fontSize="small" key="no" />];
  return (
    <Tooltip arrow title={title}>
      <Box sx={{ display: "flex", flexShrink: 0, width: 20 }}>{icon}</Box>
    </Tooltip>
  );
}

/** One check of a rule: how it last came out, its kind, then the fields that kind needs. */
export default function AlertConditionRow({
  condition,
  list,
  result,
  onChange,
  onRemove,
}: {
  condition: ManualAlertCondition;
  list: FeatureIndicatorConfig[];
  /** Latest result of this check; undefined when unknown or edited since. */
  result: ManualAlertConditionResult | undefined;
  onChange: (condition: ManualAlertCondition) => void;
  onRemove: () => void;
}) {
  return (
    <Box sx={{ alignItems: "center", columnGap: 1, display: "flex", flexWrap: "wrap", rowGap: 0.25 }}>
      <ResultIcon result={result} />
      <TextField
        label="Check"
        onChange={(event) => onChange(newCondition(event.target.value as Kind, list))}
        select
        size="small"
        slotProps={{ select: { renderValue: (kind) => KIND[kind as Kind].label } }}
        sx={{ width: 236 }}
        value={condition.k}
      >
        {/* Each choice explains itself, so the list doubles as the help. */}
        {KINDS.map((kind) => (
          <MenuItem key={kind} sx={{ alignItems: "flex-start", flexDirection: "column", maxWidth: 440, whiteSpace: "normal" }} value={kind}>
            <Typography fontWeight={600} variant="body2">
              {KIND[kind].label}
            </Typography>
            <Typography color="text.secondary" variant="caption">
              {KIND[kind].info}
            </Typography>
          </MenuItem>
        ))}
      </TextField>
      <AlertHelp info={KIND[condition.k].info} />

      {condition.k === "trend" && (
        <>
          <Box sx={{ ...GROW, display: "flex" }}>
            <AlertLevelField list={list} onChange={({ ind }) => onChange({ ...condition, ind })} types={["supertrend"]} value={condition} />
          </Box>
          <TextField
            label="Is"
            onChange={(event) => onChange({ ...condition, is: event.target.value as "up" | "down" })}
            select
            size="small"
            sx={{ width: 104 }}
            value={condition.is}
          >
            <MenuItem value="up">up</MenuItem>
            <MenuItem value="down">down</MenuItem>
          </TextField>
        </>
      )}
      {condition.k === "price" && (
        <>
          <TextField
            label="Price is"
            onChange={(event) => onChange({ ...condition, op: event.target.value as "above" | "below" })}
            select
            size="small"
            sx={{ width: 104 }}
            value={condition.op}
          >
            <MenuItem value="above">above</MenuItem>
            <MenuItem value="below">below</MenuItem>
          </TextField>
          <Box sx={{ ...GROW, display: "flex" }}>
            <AlertLevelField
              label="Level"
              list={list}
              onChange={(level) => onChange({ k: "price", op: condition.op, ...level })}
              value={condition}
            />
          </Box>
        </>
      )}
      {condition.k === "vnew" && (
        <>
          <TextField
            label="Side"
            onChange={(event) => {
              const side = event.target.value as "T" | "B" | "any";
              onChange({ k: "vnew", ...(condition.min ? { min: condition.min } : {}), ...(side === "any" ? {} : { side }) });
            }}
            select
            size="small"
            sx={GROW}
            value={condition.side ?? "any"}
          >
            <MenuItem value="any">top or bottom</MenuItem>
            <MenuItem value="T">top</MenuItem>
            <MenuItem value="B">bottom</MenuItem>
          </TextField>
          <TextField
            label="Level at least"
            onChange={(event) => {
              const min = Math.max(0, Math.floor(Number(event.target.value) || 0));
              onChange({ k: "vnew", ...(min ? { min } : {}), ...(condition.side ? { side: condition.side } : {}) });
            }}
            placeholder="any"
            size="small"
            slotProps={{ htmlInput: { inputMode: "numeric" }, inputLabel: { shrink: true } }}
            sx={{ width: 120 }}
            value={condition.min ?? ""}
          />
        </>
      )}
      {condition.k === "vpoint" && (
        <>
          <TextField
            label="Side"
            onChange={(event) => {
              const side = event.target.value as "T" | "B" | "any";
              onChange({ k: "vpoint", min: condition.min, ...(side === "any" ? {} : { side }) });
            }}
            select
            size="small"
            sx={GROW}
            value={condition.side ?? "any"}
          >
            <MenuItem value="any">top or bottom</MenuItem>
            <MenuItem value="T">top</MenuItem>
            <MenuItem value="B">bottom</MenuItem>
          </TextField>
          <TextField
            label="Level at least"
            onChange={(event) => onChange({ ...condition, min: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
            size="small"
            slotProps={{ htmlInput: { inputMode: "numeric" } }}
            sx={{ width: 120 }}
            value={condition.min}
          />
        </>
      )}
      {condition.k === "vmove" && (
        <>
          <TextField
            label="Largest"
            onChange={(event) => onChange({ ...condition, dir: event.target.value as "up" | "down" })}
            select
            size="small"
            sx={GROW}
            value={condition.dir}
          >
            <MenuItem value="up">rise (↑)</MenuItem>
            <MenuItem value="down">drop (↓)</MenuItem>
          </TextField>
          <TextField
            label="Is"
            onChange={(event) => onChange({ ...condition, op: event.target.value as "gte" | "lte" })}
            select
            size="small"
            sx={{ width: 104 }}
            value={condition.op}
          >
            <MenuItem value="gte">at least</MenuItem>
            <MenuItem value="lte">at most</MenuItem>
          </TextField>
          <AlertPercentField onChange={(pct) => onChange({ ...condition, pct })} value={condition.pct} />
        </>
      )}
      {(condition.k === "candle" || condition.k === "volume") && (
        <TextField
          label="Timeframe"
          onChange={(event) => onChange({ ...condition, tf: event.target.value as ManualAlertCandleTf })}
          select
          size="small"
          sx={{ width: 104 }}
          value={condition.tf}
        >
          {alertRules.CANDLE_TFS.map((tf) => (
            <MenuItem key={tf} value={tf}>
              {tf}
            </MenuItem>
          ))}
        </TextField>
      )}
      {condition.k === "candle" && (
        <>
          <TextField
            label="Body"
            onChange={(event) => onChange({ ...condition, dir: event.target.value as "up" | "down" | "any" })}
            select
            size="small"
            sx={GROW}
            value={condition.dir}
          >
            <MenuItem value="any">up or down</MenuItem>
            <MenuItem value="up">up (green)</MenuItem>
            <MenuItem value="down">down (red)</MenuItem>
          </TextField>
          <AlertPercentField label="At least %" onChange={(pct) => onChange({ ...condition, pct })} value={condition.pct} />
        </>
      )}
      {condition.k === "volume" && (
        <AlertPercentField label="× average" onChange={(x) => onChange({ ...condition, x })} value={condition.x} />
      )}
      <Tooltip arrow title="Remove this check">
        <IconButton onClick={onRemove} size="small">
          <CloseIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {result?.now && (
        <Typography sx={{ color: result.met ? "success.main" : "text.secondary", flexBasis: "100%", lineHeight: 1.3, pl: 3.5 }} variant="caption">
          Now: {result.now}
        </Typography>
      )}
    </Box>
  );
}
