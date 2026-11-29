"use client";

import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import { Box, Typography, type TypographyProps } from "@mui/material";
import type { ReactNode } from "react";

import IconButtonTooltip from "@/components/ui/IconButtonTooltip";

/** The dashboard's "?" icon: an explanation on hover, focus or tap. */
export function AlertHelp({ info }: { info: string }) {
  return (
    <IconButtonTooltip size="small" sx={{ color: "text.secondary", p: 0.25 }} tooltipMaxWidth={420} tooltipTitle={info}>
      <HelpOutlineIcon fontSize="inherit" />
    </IconButtonTooltip>
  );
}

/** A heading with its "?" explanation; `overline` for a label inside a card. */
export function AlertTitle({
  children,
  info,
  variant = "subtitle2",
}: {
  children: ReactNode;
  info?: string;
  variant?: Extract<TypographyProps["variant"], "subtitle2" | "overline">;
}) {
  const small = variant === "overline";
  return (
    <Box sx={{ alignItems: "center", display: "flex", gap: 0.25 }}>
      <Typography
        color={small ? "text.secondary" : "text.primary"}
        fontWeight={700}
        sx={small ? { letterSpacing: 0.6, lineHeight: 1.6 } : undefined}
        variant={variant}
      >
        {children}
      </Typography>
      {info && <AlertHelp info={info} />}
    </Box>
  );
}
