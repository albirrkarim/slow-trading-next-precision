"use client";

import StraightenIcon from "@mui/icons-material/Straighten";
import TrendingDownIcon from "@mui/icons-material/TrendingDown";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import {
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
} from "@mui/material";
import { useState } from "react";

import type { ChartContextMenuEvent } from "@/components/charts/CurrencyChart/types";
import AddIndicatorDialog from "@/components/charts/indicators/AddIndicatorDialog";
import { indicatorMenuItems } from "@/components/charts/indicators/IndicatorsMenu";
import type { ChartIndicatorsApi } from "@/components/charts/indicators/useChartIndicators";
import type { TradePlanSide } from "@/lib/system/utils/ui/trade-plan";

/**
 * The /live chart's right-click menu: draw a long or short plan at the
 * clicked price and bar, start a measurement, or add an indicator.
 */
export default function ChartContextMenu({
  menu,
  decimals,
  indicators,
  onClose,
  onDraw,
  onMeasure,
}: {
  /** Where the chart was right-clicked; null when the menu is closed. */
  menu: ChartContextMenuEvent | null;
  decimals: number;
  indicators: ChartIndicatorsApi;
  onClose: () => void;
  onDraw: (side: TradePlanSide, menu: ChartContextMenuEvent) => void;
  onMeasure: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const price = menu?.point ? menu.point.price.toFixed(decimals) : null;
  const draw = (side: TradePlanSide) => () => {
    if (menu) onDraw(side, menu);
    onClose();
  };

  return (
    <>
      <Menu
        anchorPosition={
          menu ? { left: menu.clientX, top: menu.clientY } : undefined
        }
        anchorReference="anchorPosition"
        onClose={onClose}
        // The right-click that opened it must not bring up the browser's menu over it.
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
        open={Boolean(menu)}
        slotProps={{ list: { dense: true } }}
      >
        <MenuItem disabled={!menu?.point} onClick={draw("LONG")}>
          <ListItemIcon>
            <TrendingUpIcon color="success" fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary="Long here"
            secondary={price && `Entry ${price}`}
          />
        </MenuItem>
        <MenuItem disabled={!menu?.point} onClick={draw("SHORT")}>
          <ListItemIcon>
            <TrendingDownIcon color="error" fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary="Short here"
            secondary={price && `Entry ${price}`}
          />
        </MenuItem>
        <MenuItem
          onClick={() => {
            onMeasure();
            onClose();
          }}
        >
          <ListItemIcon>
            <StraightenIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary="Measure"
            secondary="Click two points · Shift+click any time"
          />
        </MenuItem>
        <Divider />
        {indicatorMenuItems({
          close: onClose,
          hasVPoints: true,
          indicators,
          onAddIndicator: () => setPicking(true),
        })}
      </Menu>
      <AddIndicatorDialog
        hasVPoints
        indicators={indicators}
        onClose={() => setPicking(false)}
        open={picking}
      />
    </>
  );
}
