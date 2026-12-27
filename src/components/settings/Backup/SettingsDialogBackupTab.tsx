"use client";

import { useMemo, useState } from "react";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import {
  Alert,
  Box,
  Button,
  Grid,
  Stack,
  TextField,
  Typography,
} from "@mui/material";

import ConfigHashChip from "@/components/ui/ConfigHashChip";
import JsonTreeViewer from "@/components/ui/JsonTreeViewer";
import configHash from "@/lib/system/utils/config-hash";

import type { ConfigDraft, ConfigDraftSetter } from "../settings-types";
import RestoreConfigHash from "./RestoreConfigHash";
import RestoreViewToggle from "./RestoreViewToggle";
import type { RestoreView } from "./RestoreViewToggle";

const REQUIRED_CONFIG_KEYS = [
  "management",
  "runtime",
  "accounts",
] as const satisfies ReadonlyArray<keyof ConfigDraft>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text as JSON, or undefined while it is not valid JSON. */
function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Whether a text-field change came from a paste or a drop, not from typing. */
function isPaste(event: Event): boolean {
  const type = (event as InputEvent).inputType;
  return type === "insertFromPaste" || type === "insertFromDrop";
}

/**
 * Serializes the complete editable dashboard configuration for backup.
 */
export function stringifyConfigBackup(configDraft: ConfigDraft): string {
  return JSON.stringify(configDraft, null, 2);
}

/**
 * Parses and validates a complete dashboard configuration backup. Account
 * credentials omitted from the backup (e.g. a stripped backtest config) fall
 * back to the current draft's credentials for the same slug so a restore
 * never wipes saved keys.
 */
export function parseConfigBackup(
  raw: string,
  currentDraft?: ConfigDraft,
): ConfigDraft {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The pasted value is not valid JSON.");
  }

  if (!isRecord(parsed)) {
    throw new Error("The backup must be a JSON object.");
  }

  const missingKey = REQUIRED_CONFIG_KEYS.find(
    (key) => !Object.prototype.hasOwnProperty.call(parsed, key),
  );

  if (missingKey) {
    throw new Error(`The backup is missing the required "${missingKey}" field.`);
  }

  if (
    !Array.isArray(parsed.accounts) ||
    !isRecord(parsed.management) ||
    !isRecord(parsed.runtime)
  ) {
    throw new Error(
      "The backup must contain management, runtime, and accounts groups.",
    );
  }

  const imported = structuredClone(parsed) as unknown as ConfigDraft;
  const credentialsBySlug = new Map(
    (currentDraft?.accounts ?? []).map((account) => [
      account.slug,
      account.credentials,
    ]),
  );
  imported.accounts = imported.accounts.map((account) => {
    if (account.credentials) return account;
    return {
      ...account,
      credentials: credentialsBySlug.get(account.slug) ?? {
        apiKey: "",
        apiSecret: "",
      },
    };
  });
  return imported;
}

export default function SettingsDialogBackupTab({
  configDraft,
  setConfigDraft,
}: {
  configDraft: ConfigDraft;
  setConfigDraft: ConfigDraftSetter;
}) {
  const backupJson = useMemo(
    () => stringifyConfigBackup(configDraft),
    [configDraft],
  );
  const draftHash = useMemo(() => configHash.of(configDraft), [configDraft]);
  const [importJson, setImportJson] = useState("");
  const [restoreView, setRestoreView] = useState<RestoreView>("text");
  const pasted = useMemo(() => parseJson(importJson), [importJson]);
  const canTree = isRecord(pasted);
  const showTree = restoreView === "tree" && canTree;
  const invalidJson = Boolean(importJson.trim()) && pasted === undefined;
  const [message, setMessage] = useState<{
    severity: "error" | "success";
    text: string;
  } | null>(null);

  const copyBackup = async () => {
    try {
      await navigator.clipboard.writeText(backupJson);
      setMessage({
        severity: "success",
        text: "Full configuration JSON copied.",
      });
    } catch {
      setMessage({
        severity: "error",
        text: "Could not access the clipboard. Expand the tree, then select and copy the JSON manually.",
      });
    }
  };

  const loadBackup = () => {
    try {
      const importedConfig = parseConfigBackup(importJson, configDraft);
      setConfigDraft(importedConfig);
      setMessage({
        severity: "success",
        text: "Backup loaded into the settings draft. Review it, then choose Save to persist it.",
      });
    } catch (error) {
      setMessage({
        severity: "error",
        text:
          error instanceof Error
            ? error.message
            : "The configuration backup could not be loaded.",
      });
    }
  };

  return (
    <Stack gap={2}>
      <Alert severity="warning">
        This full backup contains exchange API credentials, notification
        destinations, withdrawal wallets, and all other settings. Store and
        share it securely.
      </Alert>

      {message && <Alert severity={message.severity}>{message.text}</Alert>}

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, md: 6 }}>
          <Stack gap={1}>
            <Box>
              <Typography fontWeight={700} variant="subtitle1">
                Copy Config
              </Typography>
              <Box sx={{ alignItems: "center", display: "flex", gap: 1 }}>
                <Typography color="text.secondary" variant="caption">
                  Current settings draft
                </Typography>
                <ConfigHashChip hash={draftHash} />
              </Box>
            </Box>
            <JsonTreeViewer
              ariaLabel="Current full configuration JSON"
              value={configDraft}
            />
            <Button
              onClick={() => {
                void copyBackup();
              }}
              startIcon={<ContentCopyIcon />}
              variant="outlined"
            >
              Copy Full JSON
            </Button>
          </Stack>
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Stack gap={1}>
            <Box
              sx={{
                alignItems: "flex-start",
                display: "flex",
                gap: 1,
                justifyContent: "space-between",
              }}
            >
              <Box>
                <Typography fontWeight={700} variant="subtitle1">
                  Restore Config
                </Typography>
                <Typography color="text.secondary" variant="caption">
                  Paste a complete configuration backup
                </Typography>
              </Box>
              {importJson && (
                <RestoreViewToggle
                  canTree={canTree}
                  onChange={setRestoreView}
                  onClear={() => {
                    setImportJson("");
                    setRestoreView("text");
                    setMessage(null);
                  }}
                  view={showTree ? "tree" : "text"}
                />
              )}
            </Box>
            <RestoreConfigHash configDraft={configDraft} pasted={pasted} />
            {showTree ? (
              <JsonTreeViewer
                ariaLabel="Pasted configuration JSON"
                value={pasted as object}
              />
            ) : (
              <TextField
                error={invalidJson}
                fullWidth
                helperText={
                  invalidJson &&
                  "Not valid JSON yet. Paste the whole config, from { to }."
                }
                maxRows={22}
                minRows={14}
                multiline
                onChange={(event) => {
                  const text = event.target.value;
                  setImportJson(text);
                  setMessage(null);
                  // A pasted config opens as a tree; typing stays in the text box.
                  if (isPaste(event.nativeEvent) && isRecord(parseJson(text))) {
                    setRestoreView("tree");
                  }
                }}
                placeholder='{ "management": { ... }, "runtime": { ... }, "accounts": [ ... ] }'
                slotProps={{
                  htmlInput: {
                    "aria-label": "Paste full configuration JSON",
                  },
                }}
                value={importJson}
              />
            )}
            <Button
              disabled={!importJson.trim()}
              onClick={loadBackup}
              startIcon={<UploadFileIcon />}
              variant="contained"
            >
              Load JSON Into Settings
            </Button>
          </Stack>
        </Grid>
      </Grid>
    </Stack>
  );
}
