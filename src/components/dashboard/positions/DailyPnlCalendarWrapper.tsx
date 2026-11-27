import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { Box, CircularProgress, Typography } from "@mui/material";

import DailyPnlCalendarDialog, {
  toDailyPnlCalendarTrade,
  type DailyPnlCalendarBalanceSnapshot,
} from "@/components/reports/DailyPnlCalendarDialog";
import { endpoints } from "@/components/endpoints";
import type { RuntimeDashboardAccountSummary } from "@/lib/system/dashboard";
import type { RuntimeHistoryPosition } from "@/lib/system/trading";
import type { RuntimeMode } from "@/lib/system/runtime";


export interface DailyPnlCalendarWrapperProps {
  accountSummaries: RuntimeDashboardAccountSummary[];
  activeMode: RuntimeMode;
  history: RuntimeHistoryPosition[];
}

/**
 * Selects the history and summed starting balance of accounts included in
 * accounting. The New entries switch does not matter: an account that stopped
 * opening positions keeps its past trades in the calendar.
 */
export function selectAccountingCalendarInputs(params: {
  accountSummaries: RuntimeDashboardAccountSummary[];
  history: RuntimeHistoryPosition[];
}) {
  // PROD:MULTI_ACCOUNT_DAILY_BALANCE_SNAPSHOTS
  const counted = params.accountSummaries.filter(
    (account) => account.accountingEnabled,
  );
  const countedSlugs = new Set(counted.map((account) => account.slug));

  return {
    history: params.history.filter((position) =>
      countedSlugs.has(position.account),
    ),
    startingBalanceUSDT: counted.reduce(
        (total, account) => total + account.balances.startingBalanceUSDT,
        0,
      ),
  };
}

export default function DailyPnlCalendarWrapper({
  accountSummaries,
  activeMode,
  history,
}: DailyPnlCalendarWrapperProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [balanceSnapshots, setBalanceSnapshots] = useState<
    DailyPnlCalendarBalanceSnapshot[] | null
  >(null);
  const countedInputs = useMemo(
    () => selectAccountingCalendarInputs({ accountSummaries, history }),
    [accountSummaries, history],
  );
  const calendarHistory = useMemo(
    () => countedInputs.history.map(toDailyPnlCalendarTrade),
    [countedInputs.history],
  );

  useEffect(() => {
    let mounted = true;

    async function load() {
      try {
        setLoading(true);
        setError(null);

        const snapshotsRes = await axios.get<DailyPnlCalendarBalanceSnapshot[]>(
          endpoints.system.balance.snapshots,
          { params: { mode: activeMode } },
        );

        if (mounted) {
          setBalanceSnapshots(snapshotsRes.data);
        }
      } catch (err: any) {
        if (mounted) {
          setError(err.message ?? "Failed to load data");
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    void load();

    return () => {
      mounted = false;
    };
  }, [activeMode]);

  if (loading) {
    return (
      <Box sx={{ p: 4, display: "flex", justifyContent: "center" }}>
        <CircularProgress size={32} />
      </Box>
    );
  }

  if (error || !balanceSnapshots) {
    return (
      <Box sx={{ p: 4 }}>
        <Typography color="error">
          {error ?? "Failed to load calendar data"}
        </Typography>
      </Box>
    );
  }

  return (
    <DailyPnlCalendarDialog
      history={calendarHistory}
      balanceSnapshots={balanceSnapshots}
      startingBalanceUSDT={countedInputs.startingBalanceUSDT}
    />
  );
}
