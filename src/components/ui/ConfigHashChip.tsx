"use client";

import { Chip, Tooltip } from "@mui/material";
import type { ReactNode } from "react";
import { useState } from "react";

/** What the hash covers, for tooltips. */
export const CONFIG_HASH_HELP =
  "A fingerprint of the trading settings: coins, volatility and Black Swan rules, runtime rules, and each enabled account's Trading settings and sandbox balance. Two configs with the same hash trade the same way. Names, notes, API keys, notifications and the sandbox/live switch are not part of it.";

/**
 * PROD:CONFIG_HASH — a config's 5-character hash as a chip. Click copies it.
 * `match` marks the hash as the one in use (filled, green).
 */
export default function ConfigHashChip({
  hash,
  match = false,
  tooltip = CONFIG_HASH_HELP,
}: {
  hash: string | undefined;
  match?: boolean;
  tooltip?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  if (!hash) return null;
  return (
    <Tooltip
      arrow
      onClose={() => setCopied(false)}
      title={copied ? "Copied" : <span style={{ whiteSpace: "pre-line" }}>{tooltip}</span>}
    >
      <Chip
        color={match ? "success" : "default"}
        label={hash}
        onClick={(event) => {
          event.stopPropagation();
          void navigator.clipboard?.writeText(hash).then(() => setCopied(true));
        }}
        size="small"
        sx={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontWeight: 600, letterSpacing: 0.5 }}
        variant={match ? "filled" : "outlined"}
      />
    </Tooltip>
  );
}
