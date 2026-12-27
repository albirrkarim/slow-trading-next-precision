"use client";

import { Box, Typography } from "@mui/material";
import { useMemo } from "react";

import ConfigHashChip from "@/components/ui/ConfigHashChip";
import configHash from "@/lib/system/utils/config-hash";

import type { ConfigDraft } from "../settings-types";

const SHOWN_DIFFERENCES = 6;

/** The pasted text as JSON, or undefined while it is not valid JSON. */
function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * PROD:CONFIG_HASH — the hash of the pasted config, and how its trading
 * settings differ from the current draft. Renders nothing until the pasted
 * text is a settings config.
 */
export default function RestoreConfigHash({
  configDraft,
  importJson,
}: {
  configDraft: ConfigDraft;
  importJson: string;
}) {
  const pasted = useMemo(() => parse(importJson), [importJson]);
  const hash = useMemo(() => configHash.of(pasted), [pasted]);
  const differences = useMemo(
    () => (hash ? configHash.diff(configDraft, pasted) : []),
    [configDraft, hash, pasted],
  );
  if (!hash) return null;
  const same = differences.length === 0;
  return (
    <Box>
      <Box sx={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 1 }}>
        <Typography color="text.secondary" variant="caption">
          Pasted config
        </Typography>
        <ConfigHashChip hash={hash} match={same} />
        <Typography color={same ? "success.main" : "warning.main"} variant="caption">
          {same
            ? "Same trading settings as the current draft."
            : `Differs from the current draft in ${differences.length} setting${differences.length === 1 ? "" : "s"} (current → pasted):`}
        </Typography>
      </Box>
      {!same && (
        <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
          {differences.slice(0, SHOWN_DIFFERENCES).map((difference) => (
            <Typography color="text.secondary" component="li" key={difference.path} variant="caption">
              {configHash.describe(difference)}
            </Typography>
          ))}
          {differences.length > SHOWN_DIFFERENCES && (
            <Typography color="text.secondary" component="li" variant="caption">
              and {differences.length - SHOWN_DIFFERENCES} more
            </Typography>
          )}
        </Box>
      )}
    </Box>
  );
}
