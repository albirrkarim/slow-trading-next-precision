"use client";

import CloseIcon from "@mui/icons-material/Close";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import LabelOffIcon from "@mui/icons-material/LabelOffOutlined";
import LabelIcon from "@mui/icons-material/LabelOutlined";
import SettingsIcon from "@mui/icons-material/SettingsOutlined";
import VisibilityIcon from "@mui/icons-material/VisibilityOutlined";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOffOutlined";
import { Box, ButtonBase, IconButton, Popover, Typography } from "@mui/material";
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";

import chartIndicators from "@/lib/system/utils/ui/chart-indicators";

import type { ChartIndicatorsApi } from "./useChartIndicators";
import EmaSettings from "./EmaSettings";
import SupertrendSettings from "./SupertrendSettings";
import type { SourceCandles } from "./useSourceCandles";
import VPointSettings from "./VPointSettings";
import VwapSettings from "./VwapSettings";

/** Popover id of the V-Points row (instance ids are random 6-char strings). */
const VPOINTS_ID = "__vpoints";

const ACTION_SX = { p: 0.25, "& svg": { fontSize: 15 } } as const;

/** Below this chart height (px) the legend starts collapsed: open, it would cover most of the candles. */
const COMPACT_HEIGHT = 480;
/** Below this chart width (px) the legend starts collapsed. */
const COMPACT_WIDTH = 600;

/** True while the element's parent (the chart box) is short or narrow; false before it is measured. */
function useCompactParent(ref: RefObject<HTMLElement | null>): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return () => {};
    const observer = new ResizeObserver(([entry]) => {
      const { height, width } = entry.contentRect;
      if (height > 0 && width > 0) setCompact(height < COMPACT_HEIGHT || width < COMPACT_WIDTH);
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, [ref]);
  return compact;
}

/** The legend's top row: collapses or expands it; collapsed it shows a dot per indicator. */
function LegendToggle({ open, onToggle, dots }: { open: boolean; onToggle: () => void; dots: { color: string; visible: boolean }[] }) {
  return (
    <ButtonBase
      onClick={onToggle}
      sx={{ alignItems: "center", borderRadius: 1, display: "flex", gap: 0.5, px: 0.75, py: 0.25, "&:hover": { backgroundColor: "action.hover" } }}
      title={open ? "Collapse the indicator list" : "Show the indicator list"}
    >
      {open ? <ExpandLessIcon sx={{ fontSize: 16 }} /> : <ExpandMoreIcon sx={{ fontSize: 16 }} />}
      <Typography color="text.secondary" sx={{ whiteSpace: "nowrap" }} variant="caption">
        {open ? "Indicators" : `${dots.length} indicator${dots.length === 1 ? "" : "s"}`}
      </Typography>
      {!open && (
        <Box sx={{ display: "flex", gap: 0.375 }}>
          {dots.map((dot, index) => (
            <Box key={index} sx={{ background: dot.color, borderRadius: "50%", height: 8, opacity: dot.visible ? 1 : 0.35, width: 8 }} />
          ))}
        </Box>
      )}
    </ButtonBase>
  );
}

function LegendRow({
  color,
  label,
  visible,
  onToggle,
  onLabelClick,
  children,
}: {
  color: string;
  label: string;
  visible: boolean;
  onToggle: () => void;
  onLabelClick?: (anchor: HTMLElement) => void;
  /** Extra hover actions after the eye toggle. */
  children?: ReactNode;
}) {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 0.5,
        px: 0.75,
        borderRadius: 1,
        "& .legend-actions": { opacity: 0, transition: "opacity 120ms" },
        "&:hover": { backgroundColor: "action.hover" },
        "&:hover .legend-actions": { opacity: 1 },
      }}
    >
      <Box
        sx={{
          width: 10,
          height: 10,
          borderRadius: "50%",
          flexShrink: 0,
          background: color,
          opacity: visible ? 1 : 0.35,
        }}
      />
      <Typography
        onClick={(event) => onLabelClick?.(event.currentTarget)}
        sx={{
          cursor: onLabelClick ? "pointer" : "default",
          opacity: visible ? 1 : 0.45,
          whiteSpace: "nowrap",
        }}
        variant="caption"
      >
        {label}
      </Typography>
      <Box className="legend-actions" sx={{ display: "flex" }}>
        <IconButton
          onClick={onToggle}
          size="small"
          sx={ACTION_SX}
          title={visible ? "Hide" : "Show"}
        >
          {visible ? <VisibilityIcon /> : <VisibilityOffIcon />}
        </IconButton>
        {children}
      </Box>
    </Box>
  );
}

/** Settings / duplicate / remove hover actions of one instance row. */
function ItemActions({
  onSettings,
  onDuplicate,
  onRemove,
}: {
  onSettings: (anchor: HTMLElement) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  return (
    <>
      <IconButton
        onClick={(event) => onSettings(event.currentTarget)}
        size="small"
        sx={ACTION_SX}
        title="Settings"
      >
        <SettingsIcon />
      </IconButton>
      <IconButton onClick={onDuplicate} size="small" sx={ACTION_SX} title="Duplicate">
        <ContentCopyIcon />
      </IconButton>
      <IconButton onClick={onRemove} size="small" sx={ACTION_SX} title="Remove">
        <CloseIcon />
      </IconButton>
    </>
  );
}

/** Appends a loading note while an instance's source candles are fetched. */
function withLoading(label: string, source: string | undefined, sourceCandles: SourceCandles) {
  return source && !sourceCandles[source as keyof SourceCandles]
    ? `${label} · loading ${source}…`
    : label;
}

/**
 * TradingView-style on-chart legend: one row per indicator with hover
 * actions (show/hide, settings, duplicate, remove). It collapses to one row;
 * it starts collapsed on a short or narrow chart, until the operator toggles it.
 */
export default function IndicatorLegend({
  indicators,
  hasVPoints,
  hasPlan = false,
  hasEntryAnchor,
  sourceCandles,
  vPointSource = false,
}: {
  indicators: ChartIndicatorsApi;
  hasVPoints: boolean;
  /** The chart has a trade plan to show or hide. */
  hasPlan?: boolean;
  hasEntryAnchor: boolean;
  /** Loaded runtime-faithful source candles, by interval. */
  sourceCandles: SourceCandles;
  /** The chart can switch vPoints between stored and fresh — show the tag and settings. */
  vPointSource?: boolean;
}) {
  const [editing, setEditing] = useState<{
    id: string;
    anchorEl: HTMLElement;
  } | null>(null);
  const { config } = indicators;
  const editingVwap = config.vwaps.find((item) => item.id === editing?.id);
  const editingSupertrend = config.supertrends.find((item) => item.id === editing?.id);
  const editingEma = config.emas.find((item) => item.id === editing?.id);
  const editingVPoints = editing?.id === VPOINTS_ID;
  const boxRef = useRef<HTMLDivElement>(null);
  const compact = useCompactParent(boxRef);
  /** The operator's choice; until then the chart's size decides. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? !compact;

  if (
    !hasVPoints &&
    !hasPlan &&
    config.vwaps.length === 0 &&
    config.supertrends.length === 0 &&
    config.emas.length === 0
  ) {
    return null;
  }

  const dots = [
    ...(hasVPoints ? [{ color: "#ef5350", visible: config.vPoints && !config.hidden }] : []),
    ...(hasPlan ? [{ color: "linear-gradient(180deg, #26a69a 50%, #ef5350 50%)", visible: config.plan }] : []),
    ...config.vwaps.map((item) => ({ color: item.color, visible: item.visible && !config.hidden })),
    ...config.supertrends.map((item) => ({ color: "linear-gradient(90deg, #26a69a 50%, #ef5350 50%)", visible: item.visible && !config.hidden })),
    ...config.emas.map((item) => ({ color: item.color, visible: item.visible && !config.hidden })),
  ];

  return (
    <Box
      ref={boxRef}
      sx={{
        position: "absolute",
        top: 4,
        left: 4,
        zIndex: 3,
        py: 0.25,
        borderRadius: 1,
        backgroundColor: (theme) =>
          theme.palette.mode === "dark"
            ? "rgba(18, 18, 18, 0.7)"
            : "rgba(255, 255, 255, 0.75)",
      }}
    >
      <Box sx={{ alignItems: "center", display: "flex", pr: 0.5 }}>
        <LegendToggle dots={dots} onToggle={() => setChosen(!open)} open={open} />
        <IconButton
          onClick={() => indicators.setHidden(!config.hidden)}
          size="small"
          sx={ACTION_SX}
          title={
            config.hidden
              ? "Show the indicators again"
              : "Hide every indicator on the chart (drawings and positions stay)"
          }
        >
          {config.hidden ? <VisibilityOffIcon /> : <VisibilityIcon />}
        </IconButton>
        <IconButton
          onClick={() => indicators.setLabels(!config.labels)}
          size="small"
          sx={ACTION_SX}
          title={
            config.labels
              ? "Hide the indicator names on the price axis (the lines stay)"
              : "Show the indicator names on the price axis"
          }
        >
          {config.labels ? <LabelIcon /> : <LabelOffIcon />}
        </IconButton>
      </Box>
      {open && hasVPoints && (
        <LegendRow
          color="#ef5350"
          label={
            vPointSource
              ? `Volatility Points [${chartIndicators.vPointSource.label(config.vPointSource)}]`
              : "Volatility Points"
          }
          onLabelClick={
            vPointSource ? (anchorEl) => setEditing({ id: VPOINTS_ID, anchorEl }) : undefined
          }
          onToggle={() => indicators.setVPoints(!config.vPoints)}
          visible={config.vPoints && !config.hidden}
        >
          {vPointSource && (
            <IconButton
              onClick={(event) => setEditing({ id: VPOINTS_ID, anchorEl: event.currentTarget })}
              size="small"
              sx={ACTION_SX}
              title="Settings"
            >
              <SettingsIcon />
            </IconButton>
          )}
        </LegendRow>
      )}
      {open && hasPlan && (
        <LegendRow
          color="linear-gradient(180deg, #26a69a 50%, #ef5350 50%)"
          label="Trade Plan"
          onToggle={() => indicators.setPlan(!config.plan)}
          visible={config.plan}
        />
      )}
      {open && config.vwaps.map((item) => (
        <LegendRow
          color={item.color}
          key={item.id}
          label={withLoading(
            chartIndicators.vwap.label(item),
            item.visible ? chartIndicators.vwap.source(item) : undefined,
            sourceCandles,
          )}
          onLabelClick={(anchorEl) => setEditing({ id: item.id, anchorEl })}
          onToggle={() =>
            indicators.updateVwap(item.id, { visible: !item.visible })
          }
          visible={item.visible && !config.hidden}
        >
          <ItemActions
            onDuplicate={() => indicators.duplicateVwap(item.id)}
            onRemove={() => indicators.removeVwap(item.id)}
            onSettings={(anchorEl) => setEditing({ id: item.id, anchorEl })}
          />
        </LegendRow>
      ))}
      {open && config.supertrends.map((item) => (
        <LegendRow
          color="linear-gradient(90deg, #26a69a 50%, #ef5350 50%)"
          key={item.id}
          label={withLoading(
            chartIndicators.supertrend.label(item),
            item.visible ? item.src : undefined,
            sourceCandles,
          )}
          onLabelClick={(anchorEl) => setEditing({ id: item.id, anchorEl })}
          onToggle={() =>
            indicators.updateSupertrend(item.id, { visible: !item.visible })
          }
          visible={item.visible && !config.hidden}
        >
          <ItemActions
            onDuplicate={() => indicators.duplicateSupertrend(item.id)}
            onRemove={() => indicators.removeSupertrend(item.id)}
            onSettings={(anchorEl) => setEditing({ id: item.id, anchorEl })}
          />
        </LegendRow>
      ))}
      {open && config.emas.map((item) => (
        <LegendRow
          color={item.color}
          key={item.id}
          label={withLoading(
            chartIndicators.ema.label(item),
            item.visible ? item.src : undefined,
            sourceCandles,
          )}
          onLabelClick={(anchorEl) => setEditing({ id: item.id, anchorEl })}
          onToggle={() => indicators.updateEma(item.id, { visible: !item.visible })}
          visible={item.visible && !config.hidden}
        >
          <ItemActions
            onDuplicate={() => indicators.duplicateEma(item.id)}
            onRemove={() => indicators.removeEma(item.id)}
            onSettings={(anchorEl) => setEditing({ id: item.id, anchorEl })}
          />
        </LegendRow>
      ))}
      <Popover
        anchorEl={editing?.anchorEl}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        onClose={() => setEditing(null)}
        open={Boolean(editing && (editingVwap || editingSupertrend || editingEma || editingVPoints))}
      >
        {editingVwap && (
          <VwapSettings
            config={editingVwap}
            hasEntryAnchor={hasEntryAnchor}
            key={editingVwap.id}
            onChange={(patch) => indicators.updateVwap(editingVwap.id, patch)}
          />
        )}
        {editingVPoints && (
          <VPointSettings
            config={config.vPointSource}
            onChange={indicators.updateVPointSource}
          />
        )}
        {editingEma && (
          <EmaSettings
            config={editingEma}
            key={editingEma.id}
            onChange={(patch) => indicators.updateEma(editingEma.id, patch)}
          />
        )}
        {editingSupertrend && (
          <SupertrendSettings
            config={editingSupertrend}
            key={editingSupertrend.id}
            onChange={(patch) => indicators.updateSupertrend(editingSupertrend.id, patch)}
          />
        )}
      </Popover>
    </Box>
  );
}
