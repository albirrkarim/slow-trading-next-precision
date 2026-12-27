"use client";

import { useEffect, useMemo, useState } from "react";

import axios from "axios";

import { endpoints } from "@/components/endpoints";
import { entryDiagnosticsStore } from "../state/use-entry-diagnostics";
import { systemLog } from "@/lib/system/logging";

import {
  computeAutoEntryActive,
  computeDayPreview,
  computeOpenPositionSummary,
  makeConfigDraft,
} from "@/components/settings/helpers";
import type {
  ConfigDraft,
  ConfigDraftSetter,
  DashboardState,
  LiveDashboardNavbarProps,
} from "./navbar-types";

interface WithdrawTryResponse {
  message: string;
}

interface UseLiveDashboardNavbarArgs {
  dashboardState: DashboardState | null;
  onRefresh: LiveDashboardNavbarProps["onRefresh"];
  selectedAccountSlug?: string;
  setSelectedAccountSlug?: (slug: string) => void;
}

function buildWithdrawalPayload(
  configDraft: ConfigDraft,
  selectedAccountSlug?: string,
) {
  const withdrawal = configDraft.runtime.withdrawal;
  return {
    autoEnabled: withdrawal.autoEnabled,
    schedules: withdrawal.schedules.map((schedule, index) => ({
      id: schedule.id || `schedule-${index + 1}`,
      account:
        schedule.account ||
        selectedAccountSlug ||
        configDraft.accounts[0]?.slug,
      name: schedule.name || `Schedule ${index + 1}`,
      enabled: schedule.enabled,
      amountUSDT: Math.max(0, Number(schedule.amountUSDT) || 0),
      dayOfMonth: Math.min(
        31,
        Math.max(1, Math.floor(Number(schedule.dayOfMonth) || 1)),
      ),
      walletId: schedule.walletId || undefined,
      targetNetwork: schedule.targetNetwork,
      targetWalletAddress: schedule.targetWalletAddress,
      lastAttemptAt: schedule.lastAttemptAt,
      lastSuccessAt: schedule.lastSuccessAt,
      lastQueuedAt: schedule.lastQueuedAt,
      lastStatus: schedule.lastStatus,
    })),
    walletBook: withdrawal.walletBook.map((wallet, index) => ({
      id: wallet.id || `wallet-${index + 1}`,
      name: wallet.name || `Wallet ${index + 1}`,
      network: wallet.network,
      address: wallet.address,
    })),
  };
}

export function useLiveDashboardNavbar({
  dashboardState,
  onRefresh,
  selectedAccountSlug,
  setSelectedAccountSlug,
}: UseLiveDashboardNavbarArgs) {
  const [configDraft, setConfigDraftState] = useState<ConfigDraft | null>(null);
  const [safeHavenUSDT, setSafeHavenUSDT] = useState(0);
  const [refreshingBalanceAccount, setRefreshingBalanceAccount] = useState<
    string | null
  >(null);
  const [resettingSandboxAccount, setResettingSandboxAccount] = useState<
    string | null
  >(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [pushingOnlineStorage, setPushingOnlineStorage] = useState(false);
  const [syncingOnlineStorage, setSyncingOnlineStorage] = useState(false);
  const [tryingWithdraw, setTryingWithdraw] = useState(false);
  const [isSettingsDialogOpen, setIsSettingsDialogOpen] = useState(false);
  const [isConfigDraftDirty, setIsConfigDraftDirty] = useState(false);

  useEffect(() => {
    if (!dashboardState) {
      setConfigDraftState(null);
      return;
    }

    if (isSettingsDialogOpen && isConfigDraftDirty) {
      return;
    }

    setConfigDraftState(makeConfigDraft(dashboardState));
    setSafeHavenUSDT(dashboardState.balances.safeHaven ?? 0);
  }, [dashboardState, isConfigDraftDirty, isSettingsDialogOpen]);

  const setConfigDraft: ConfigDraftSetter = (value) => {
    if (isSettingsDialogOpen) {
      setIsConfigDraftDirty(true);
    }

    setConfigDraftState((prev) =>
      typeof value === "function" ? value(prev) : value,
    );
  };

  const openSettingsDialog = () => {
    setIsSettingsDialogOpen(true);
    setIsConfigDraftDirty(false);
  };

  const closeSettingsDialog = () => {
    setIsSettingsDialogOpen(false);
    setIsConfigDraftDirty(false);
  };

  const saveConfig = async (handleClose?: () => void) => {
    if (!configDraft) {
      return;
    }

    setSavingConfig(true);
    try {
      if (configDraft.management.symbols.length === 0) {
        alert("Please define at least one symbol");
        return;
      }

      const { mcp: _mcp, ...runtime } = configDraft.runtime;

      await axios.put(endpoints.system.account.list, {
        accounts: configDraft.accounts,
      });

      await axios.put(endpoints.system.state, {
        // "" selects the default pipeline; `undefined` would be dropped by JSON
        // and the server would keep the previous strategy.
        config: {
          ...configDraft.management,
          strategy: configDraft.management.strategy ?? "",
          // PROD:CONFIG_BACKTEST — null removes a reference the draft no
          // longer has (a restored config that came from no saved run).
          backtest: configDraft.management.backtest ?? null,
        },
        ...runtime,
        account: selectedAccountSlug,
        safeHavenUSDT: Math.max(0, Number(safeHavenUSDT) || 0),
      });

      setIsConfigDraftDirty(false);
      handleClose?.();
      await onRefresh();
      await entryDiagnosticsStore.refresh();
    } catch (error: any) {
      systemLog.error(error);
      alert(error.response?.data?.error ?? "Save config failed");
    } finally {
      setSavingConfig(false);
    }
  };

  const tryWithdrawNow = async (scheduleId: string) => {
    if (!configDraft) {
      return;
    }

    const schedule = configDraft.runtime.withdrawal.schedules.find(
      (item) => item.id === scheduleId,
    );
    if (!schedule) {
      alert("Please choose a withdrawal schedule first.");
      return;
    }

    setTryingWithdraw(true);
    try {
      await axios.put(endpoints.system.state, {
        account: selectedAccountSlug,
        safeHavenUSDT: Math.max(0, Number(safeHavenUSDT) || 0),
        withdrawal: buildWithdrawalPayload(configDraft, selectedAccountSlug),
      });

      const response = await axios.post<WithdrawTryResponse>(
        endpoints.system.withdraw,
        { scheduleId },
      );
      alert(response.data.message);
      setIsConfigDraftDirty(false);
      await onRefresh();
    } catch (error: any) {
      systemLog.error(error);
      alert(
        error?.response?.data?.message ??
          error?.response?.data?.error ??
          "Try withdraw flow failed",
      );
    } finally {
      setTryingWithdraw(false);
    }
  };

  const refreshBalance = async (accountSlug: string) => {
    setRefreshingBalanceAccount(accountSlug);
    try {
      await axios.post(endpoints.system.balance.refresh, {
        account: accountSlug,
      });
      await onRefresh();
    } catch (error: any) {
      systemLog.error(error);
      alert(
        error?.response?.data?.error ??
          `Failed to refresh live balance for ${accountSlug}`,
      );
    } finally {
      setRefreshingBalanceAccount(null);
    }
  };

  const resetSandbox = async (accountSlug: string) => {
    if (!configDraft) {
      return;
    }
    const account = configDraft.accounts.find(
      (candidate) => candidate.slug === accountSlug,
    );
    if (!account) {
      alert("Account not found");
      return;
    }

    if (
      !confirm(
        `Reset ${account.name} sandbox positions, history, and balance to its configured initial balance?`,
      )
    ) {
      return;
    }

    setResettingSandboxAccount(account.slug);
    try {
      const initialBalanceUSDT = Math.max(
        0,
        Number(account.sandbox.initialBalanceUSDT) || 0,
      );
      await axios.post(endpoints.system.reset, {
        account: account.slug,
        initialBalanceUSDT,
      });
      await onRefresh();
    } catch (error) {
      systemLog.error(error);
      alert("Reset sandbox failed");
    } finally {
      setResettingSandboxAccount(null);
    }
  };

  const syncOnlineStorageToLocal = async (onlineBaseUrl: string) => {
    const normalizedOnlineBaseUrl = onlineBaseUrl.trim();

    if (!normalizedOnlineBaseUrl) {
      alert("Please enter the online base URL to sync from.");
      return;
    }

    if (
      !confirm(
        `Replace this server's persistent storage with storage from ${normalizedOnlineBaseUrl}? A timestamped backup of this server will be created first.`,
      )
    ) {
      return;
    }

    setSyncingOnlineStorage(true);
    try {
      const response = await axios.post(endpoints.system.debug.syncOnlineToLocal, {
        onlineBaseUrl: normalizedOnlineBaseUrl,
      });
      const backupPath = response.data?.backupPath
        ? `\nBackup: ${response.data.backupPath}`
        : "";
      alert(
        `Storage cloned from ${normalizedOnlineBaseUrl} to this server.${backupPath}`,
      );
      setIsConfigDraftDirty(false);
    } catch (error: any) {
      systemLog.error(error);
      alert(
        error?.response?.data?.error ??
          error?.response?.data?.message ??
          "Storage clone failed",
      );
    } finally {
      setSyncingOnlineStorage(false);
    }
  };

  const pushLocalStorageToOnline = async (onlineBaseUrl: string) => {
    const normalizedOnlineBaseUrl = onlineBaseUrl.trim();

    if (!normalizedOnlineBaseUrl) {
      alert("Please enter the online base URL to push to.");
      return;
    }

    if (
      !confirm(
        `Replace ${normalizedOnlineBaseUrl}'s persistent storage with this server's storage? A timestamped backup of the remote server will be created first.`,
      )
    ) {
      return;
    }

    setPushingOnlineStorage(true);
    try {
      const response = await axios.post(endpoints.system.debug.syncLocalToOnline, {
        onlineBaseUrl: normalizedOnlineBaseUrl,
      });
      const backupPath = response.data?.backupPath
        ? `\nRemote backup: ${response.data.backupPath}`
        : "";
      alert(
        `Storage pushed from this server to ${normalizedOnlineBaseUrl}.${backupPath}`,
      );
    } catch (error: any) {
      systemLog.error(error);
      alert(
        error?.response?.data?.error ??
          error?.response?.data?.message ??
          "Storage push failed",
      );
    } finally {
      setPushingOnlineStorage(false);
    }
  };

  const isActive = computeAutoEntryActive(dashboardState);

  const openPositionSummary = useMemo(
    () => computeOpenPositionSummary(dashboardState),
    [dashboardState],
  );

  const dayPreview = useMemo(
    () => computeDayPreview(dashboardState),
    [dashboardState],
  );

  return {
    configDraft,
    dayPreview,
    isActive,
    openPositionSummary,
    pushLocalStorageToOnline,
    pushingOnlineStorage,
    refreshBalance,
    refreshingBalanceAccount,
    resetSandbox,
    resettingSandboxAccount,
    saveConfig,
    safeHavenUSDT,
    savingConfig,
    selectedAccountSlug,
    setSelectedAccountSlug,
    syncOnlineStorageToLocal,
    syncingOnlineStorage,
    tryWithdrawNow,
    tryingWithdraw,
    closeSettingsDialog,
    openSettingsDialog,
    setConfigDraft,
    setSafeHavenUSDT,
  };
}
