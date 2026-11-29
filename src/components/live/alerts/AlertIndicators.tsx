"use client";

import AddIcon from "@mui/icons-material/Add";
import DownloadIcon from "@mui/icons-material/Download";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import { Box, Button, IconButton, Menu, MenuItem, Switch, Tooltip, Typography } from "@mui/material";
import { useState } from "react";

import FeatureIndicatorCard from "@/components/settings/Features/FeatureIndicatorCard";
import indicators, {
  MAX_INDICATORS,
  type FeatureIndicatorConfig,
  type FeatureIndicatorType,
} from "@/lib/features/indicators";

import { AlertTitle } from "./AlertHelp";

/** One indicator as a single line; its fields open on Edit. */
function IndicatorRow({
  item,
  usedBy,
  onEdit,
  onToggle,
}: {
  item: FeatureIndicatorConfig;
  /** Rules that read this indicator. */
  usedBy: number;
  onEdit: () => void;
  onToggle: (on: boolean) => void;
}) {
  const enabled = item.on !== false;
  return (
    <Box
      sx={{
        alignItems: "center",
        bgcolor: "background.paper",
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        display: "flex",
        gap: 0.5,
        opacity: enabled ? 1 : 0.6,
        pl: 1.25,
        pr: 0.5,
        py: 0.25,
      }}
    >
      <Typography noWrap sx={{ flex: 1, minWidth: 0 }} title={`ind.${item.type}.${item.id}`} variant="body2">
        {indicators.config.summary(item)}
      </Typography>
      <Typography color="text.secondary" sx={{ flexShrink: 0 }} variant="caption">
        {usedBy > 0 ? `${usedBy} rule${usedBy === 1 ? "" : "s"}` : "unused"}
      </Typography>
      <Tooltip arrow title={enabled ? "On. Switch off to stop computing it; rules that read it then have no reading." : "Off"}>
        <Switch checked={enabled} onChange={(_, on) => onToggle(on)} size="small" />
      </Tooltip>
      <Tooltip arrow title="Edit, duplicate or remove">
        <IconButton onClick={onEdit} size="small">
          <EditOutlinedIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Box>
  );
}

/**
 * The operator's own indicator list for alerts — the same instance editor
 * as Settings → Features, but a separate list: nothing here reaches
 * automatic trading. Each instance has a fixed timeframe, so an alert means
 * the same thing whatever the chart is showing.
 */
export default function AlertIndicators({
  list,
  usage,
  onChange,
  onImportFromChart,
  onShowOnChart,
}: {
  list: FeatureIndicatorConfig[];
  /** How many rules read each indicator id. */
  usage: Record<string, number>;
  onChange: (update: (current: FeatureIndicatorConfig[]) => FeatureIndicatorConfig[]) => void;
  /** Copies the indicators visible on the chart into the list; returns what happened, in words. */
  onImportFromChart: () => string;
  /** Adds the list to the chart's indicator stack so the lines are visible. */
  onShowOnChart: () => void;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [importNote, setImportNote] = useState<string | null>(null);
  /** Position of the indicator being edited; ids can change while editing. */
  const [editing, setEditing] = useState<number | null>(null);
  const add = (type: FeatureIndicatorType) => {
    onChange((current) => [...current, indicators.config.create(type, current)]);
    setEditing(list.length);
    setAnchorEl(null);
  };
  const patch = (index: number, change: Partial<FeatureIndicatorConfig>) =>
    onChange((current) => current.map((entry, i) => (i === index ? ({ ...entry, ...change } as FeatureIndicatorConfig) : entry)));

  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <AlertTitle info="Your own list of indicators for alerts, separate from the ones automatic trading uses: nothing here changes an automatic trade. Each has a fixed timeframe, so a rule means the same whatever the chart shows. Rules for every coin pick from this list.">
        Alert indicators
      </AlertTitle>
      {list.length === 0 && (
        <Typography color="text.secondary" variant="body2">
          None yet. Import the ones showing on your chart, or add one.
        </Typography>
      )}
      {list.map((item, index) =>
        editing === index ? (
          <Box key={`${index}:${item.id}`} sx={{ display: "grid", gap: 0.5, justifyItems: "end" }}>
            <Box sx={{ width: "100%" }}>
              <FeatureIndicatorCard
                item={item}
                onChange={(change) => patch(index, change)}
                onDuplicate={() =>
                  onChange((current) => [
                    ...current,
                    // Same params under the next free id of its type.
                    { ...item, id: indicators.config.create(item.type, current).id } as FeatureIndicatorConfig,
                  ])
                }
                onRemove={() => {
                  onChange((current) => current.filter((_, i) => i !== index));
                  setEditing(null);
                }}
                takenIds={new Set(list.filter((_, i) => i !== index).map((entry) => entry.id))}
              />
            </Box>
            <Button onClick={() => setEditing(null)} size="small">
              Done
            </Button>
          </Box>
        ) : (
          <IndicatorRow
            item={item}
            key={`${index}:${item.id}`}
            onEdit={() => setEditing(index)}
            onToggle={(on) => patch(index, { on: on ? undefined : false })}
            usedBy={usage[item.id] ?? 0}
          />
        ),
      )}
      <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
        <Tooltip
          arrow
          title="Copies the indicators visible on the chart, with their settings, and the chart's Volatility Points source. An indicator that follows the chart's candles is fixed to the timeframe the chart shows now."
        >
          <Button onClick={() => setImportNote(onImportFromChart())} size="small" startIcon={<DownloadIcon />} variant="outlined">
            Import from chart
          </Button>
        </Tooltip>
        <Button
          disabled={list.length >= MAX_INDICATORS}
          onClick={(event) => setAnchorEl(event.currentTarget)}
          size="small"
          startIcon={<AddIcon />}
          variant="outlined"
        >
          Add
        </Button>
        <Tooltip arrow title="Draws these indicators on the chart, each on its own timeframe, so you can see the levels your rules read.">
          <span>
            <Button disabled={list.length === 0} onClick={onShowOnChart} size="small" startIcon={<ShowChartIcon />}>
              Show on chart
            </Button>
          </span>
        </Tooltip>
      </Box>
      {importNote && (
        <Typography color="text.secondary" variant="caption">
          {importNote}
        </Typography>
      )}
      <Menu anchorEl={anchorEl} onClose={() => setAnchorEl(null)} open={Boolean(anchorEl)}>
        {indicators.registry.types.map((type) => (
          <MenuItem key={type} onClick={() => add(type)}>
            {indicators.registry.definitions[type].label}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}
