"use client";

import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { Box, Button, IconButton, MenuItem, TextField, Typography } from "@mui/material";

import planCoinDrafts, { type PlanCoinDraft } from "@/lib/system/utils/ui/plan-coin-drafts";

import { AlertTitle } from "../alerts/AlertHelp";

const NUMBER_PROPS = { htmlInput: { inputMode: "decimal" as const } };
const KIND_LABEL: Record<PlanCoinDraft["k"], string> = {
  vmove: "Latest point moved",
  vnew: "New point",
};

function CoinRow({
  draft,
  coins,
  onChange,
  onRemove,
}: {
  draft: PlanCoinDraft;
  coins: string[];
  onChange: (patch: Partial<PlanCoinDraft>) => void;
  onRemove: () => void;
}) {
  const field = (key: "up" | "down" | "min") => ({
    fullWidth: true,
    onChange: (event: { target: { value: string } }) => onChange({ [key]: event.target.value }),
    size: "small" as const,
    slotProps: NUMBER_PROPS,
    value: draft[key],
  });
  // A saved rule may name a coin that has since left the engine's list.
  const options = coins.includes(draft.s) ? coins : [draft.s, ...coins];

  return (
    <Box
      sx={{
        alignItems: "center",
        display: "grid",
        gap: 1,
        gridTemplateColumns: { sm: "84px minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr) auto", xs: "1fr 1fr" },
      }}
    >
      <TextField label="Coin" onChange={(event) => onChange({ s: event.target.value })} select size="small" value={draft.s}>
        {options.map((coin) => (
          <MenuItem key={coin} value={coin}>
            {coin}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Closes when"
        onChange={(event) => onChange({ k: event.target.value as PlanCoinDraft["k"] })}
        select
        size="small"
        value={draft.k}
      >
        {(Object.keys(KIND_LABEL) as PlanCoinDraft["k"][]).map((kind) => (
          <MenuItem key={kind} value={kind}>
            {KIND_LABEL[kind]}
          </MenuItem>
        ))}
      </TextField>
      {draft.k === "vmove" ? (
        <>
          <TextField {...field("up")} error={planCoinDrafts.incomplete(draft)} label="Rise ≥ %" />
          <TextField {...field("down")} error={planCoinDrafts.incomplete(draft)} label="Drop ≥ %" />
        </>
      ) : (
        <>
          <TextField
            label="Side"
            onChange={(event) => onChange({ side: event.target.value as PlanCoinDraft["side"] })}
            select
            size="small"
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
            value={draft.side}
          >
            <MenuItem value="">Any side</MenuItem>
            <MenuItem value="T">Top</MenuItem>
            <MenuItem value="B">Bottom</MenuItem>
          </TextField>
          <TextField {...field("min")} label="Level ≥" placeholder="any" slotProps={{ ...NUMBER_PROPS, inputLabel: { shrink: true } }} />
        </>
      )}
      <IconButton aria-label="Remove this rule" onClick={onRemove} size="small">
        <DeleteOutlineIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

/**
 * "Close on a coin": rules that close the position on a volatility point of
 * any coin the engine tracks — another coin, such as BTC, or its own.
 */
export default function ManualPlanCoins({
  rows,
  coins,
  movePct,
  onChange,
}: {
  rows: PlanCoinDraft[];
  /** Coins the engine tracks. */
  coins: string[];
  /** Engine's vPoint move threshold, named in the help. */
  movePct: number;
  onChange: (rows: PlanCoinDraft[]) => void;
}) {
  const patch = (id: string, change: Partial<PlanCoinDraft>) =>
    onChange(rows.map((row) => (row.id === id ? { ...row, ...change } : row)));

  return (
    <Box sx={{ display: "grid", gap: 1.25 }}>
      <Box sx={{ alignItems: "center", display: "flex", justifyContent: "space-between" }}>
        <AlertTitle
          info={`Closes this position on a volatility point of a coin the engine tracks (its coin list in Settings → Management, plus BTC): another coin or this one. The first row that holds closes it, at the price of that engine check. "Latest point moved": the coin's latest volatility point has risen or dropped at least this much since it formed; give one or both, either one closes. A value near the engine's move threshold (${movePct}%) is rarely reached, because a new point forms around there and the move starts again from zero. "New point": the coin prints a new top or bottom after you save, optionally only at a level or beyond.`}
          variant="overline"
        >
          Close on a coin
        </AlertTitle>
        <Button
          disabled={coins.length === 0}
          onClick={() => onChange([...rows, planCoinDrafts.blank(coins.includes("BTC") ? "BTC" : coins[0])])}
          size="small"
          startIcon={<AddIcon fontSize="small" />}
          sx={{ textTransform: "none" }}
        >
          Add
        </Button>
      </Box>
      {rows.map((row) => (
        <CoinRow
          coins={coins}
          draft={row}
          key={row.id}
          onChange={(change) => patch(row.id, change)}
          onRemove={() => onChange(rows.filter((item) => item.id !== row.id))}
        />
      ))}
      {rows.some(planCoinDrafts.incomplete) && (
        <Typography color="error" variant="caption">
          Give a rise or a drop for each &quot;moved&quot; row.
        </Typography>
      )}
    </Box>
  );
}
