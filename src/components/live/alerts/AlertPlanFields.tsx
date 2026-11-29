"use client";

import { Box, MenuItem, TextField } from "@mui/material";

import type { FeatureIndicatorConfig } from "@/lib/features/indicators";
import type { ManualAlertPlan, ManualAlertTarget } from "@/lib/system/alerts/types";

import AlertLevelField from "./AlertLevelField";

type TargetMode = "none" | "pct" | "level";

function modeOf(target: ManualAlertTarget | undefined): TargetMode {
  if (!target) return "none";
  return "pct" in target ? "pct" : "level";
}

/** One plan price: none, a percent from the alert price, or an indicator level. */
function TargetField({
  label,
  target,
  list,
  onChange,
}: {
  label: string;
  target: ManualAlertTarget | undefined;
  list: FeatureIndicatorConfig[];
  onChange: (target: ManualAlertTarget | undefined) => void;
}) {
  const mode = modeOf(target);
  return (
    <Box sx={{ alignItems: "center", display: "flex", gap: 1 }}>
      <TextField
        label={label}
        onChange={(event) => {
          const next = event.target.value as TargetMode;
          onChange(next === "none" ? undefined : next === "pct" ? { pct: 2 } : { ind: list[0]?.id ?? "" });
        }}
        select
        size="small"
        sx={{ width: 168 }}
        value={mode}
      >
        <MenuItem value="none">none</MenuItem>
        <MenuItem value="pct">% from the price</MenuItem>
        <MenuItem value="level">indicator level</MenuItem>
      </TextField>
      {target && "pct" in target && (
        <TextField
          label="Percent"
          onChange={(event) => onChange({ pct: Math.max(0, Number(event.target.value) || 0) })}
          size="small"
          slotProps={{ htmlInput: { inputMode: "decimal" } }}
          sx={{ width: 140 }}
          value={target.pct}
        />
      )}
      {target && "ind" in target && <AlertLevelField label="Level" list={list} onChange={onChange} value={target} />}
    </Box>
  );
}

/**
 * The trade a rule suggests in its alert. It is only a suggestion: the
 * alert link draws it on the chart and the operator decides.
 */
export default function AlertPlanFields({
  plan,
  list,
  onChange,
}: {
  plan: ManualAlertPlan | undefined;
  list: FeatureIndicatorConfig[];
  onChange: (plan: ManualAlertPlan | undefined) => void;
}) {
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <Box sx={{ alignItems: "center", display: "flex", gap: 1 }}>
        <TextField
          label="Suggest"
          onChange={(event) => {
            const dir = event.target.value as "none" | "LONG" | "SHORT";
            onChange(dir === "none" ? undefined : { ...plan, dir });
          }}
          select
          size="small"
          sx={{ width: 168 }}
          value={plan?.dir ?? "none"}
        >
          <MenuItem value="none">no plan</MenuItem>
          <MenuItem value="LONG">a long</MenuItem>
          <MenuItem value="SHORT">a short</MenuItem>
        </TextField>
        {plan && (
          <TextField
            label="Timeout, hours"
            onChange={(event) => {
              const expH = Number(event.target.value);
              onChange({ ...plan, expH: expH > 0 ? expH : undefined });
            }}
            size="small"
            slotProps={{ htmlInput: { inputMode: "decimal" } }}
            sx={{ width: 140 }}
            value={plan.expH ?? ""}
          />
        )}
      </Box>
      {plan && (
        <>
          <TargetField label="Take profit" list={list} onChange={(tp) => onChange({ ...plan, tp })} target={plan.tp} />
          <TargetField label="Stop loss" list={list} onChange={(sl) => onChange({ ...plan, sl })} target={plan.sl} />
        </>
      )}
    </Box>
  );
}
