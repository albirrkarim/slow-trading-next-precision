"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSnackbar } from "notistack";
import {
    Box,
    Button,
    IconButton,
    MenuItem,
    TextField,
    Tooltip,
    Typography,
} from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";

import MetricCondition from "@/components/ui/MetricCondition";

import {
    filterTradeHistory,
    readStoredFilters,
    TRADE_METRICS,
    TRADE_OPERATORS,
    writeStoredFilters,
} from "./trade-filters";
import type {
    FilterableTrade,
    TradeMetric,
    TradeOperator,
} from "./trade-filters";
import { TradeTableViewSlotContext } from "./TradeTableViewMenu";
import type { TradeHistoryAccount } from "./types";

/**
 * Trade-history filter bar — account picker, entry-date bounds, and one
 * composable `metric operator value` condition, AND-combined. Raw values
 * persist in localStorage under `storageKey` so reloads and remounts keep
 * them; children receive the filtered history via render prop. The right
 * side holds the result count and table actions, including the View menu
 * of the table rendered below.
 */
export function TradeHistoryFilters<T extends FilterableTrade>({
    accounts = [],
    children,
    history,
    storageKey,
}: {
    accounts?: TradeHistoryAccount[];
    children: (filtered: T[]) => ReactNode;
    history: T[];
    storageKey: string;
}) {
    const [storedFilters] = useState(() => readStoredFilters(storageKey));
    const [filterAccount, setFilterAccount] = useState(
        storedFilters.account ?? "",
    );
    const [filterOrigin, setFilterOrigin] = useState<"" | "manual" | "auto">(
        storedFilters.origin === "manual" || storedFilters.origin === "auto"
            ? storedFilters.origin
            : "",
    );
    const [filterFromDate, setFilterFromDate] = useState(
        storedFilters.from ?? "",
    );
    const [filterToDate, setFilterToDate] = useState(storedFilters.to ?? "");
    const [filterMetric, setFilterMetric] = useState<TradeMetric>(
        storedFilters.metric && storedFilters.metric in TRADE_METRICS
            ? (storedFilters.metric as TradeMetric)
            : "entryLevel",
    );
    const [filterOperator, setFilterOperator] = useState<TradeOperator>(
        storedFilters.operator && storedFilters.operator in TRADE_OPERATORS
            ? (storedFilters.operator as TradeOperator)
            : "lt",
    );
    const [filterValue, setFilterValue] = useState(storedFilters.value ?? "");
    const { enqueueSnackbar } = useSnackbar();
    const [viewSlot, setViewSlot] = useState<HTMLElement | null>(null);
    const hasFilters = Boolean(
        filterAccount || filterOrigin || filterFromDate || filterToDate || filterValue,
    );
    const effectiveFilterAccount = accounts.some(
        (account) => account.slug === filterAccount,
    )
        ? filterAccount
        : "";
    const filterFromMs = filterFromDate
        ? new Date(`${filterFromDate}T00:00:00`).getTime()
        : undefined;
    const filterToMs = filterToDate
        ? new Date(`${filterToDate}T23:59:59.999`).getTime()
        : undefined;
    const filterValueN =
        filterValue === "" || !Number.isFinite(Number(filterValue))
            ? undefined
            : Number(filterValue);
    const filteredHistory = useMemo(
        () =>
            filterTradeHistory(history, {
                account: effectiveFilterAccount || undefined,
                fromMs: filterFromMs,
                metric: filterMetric,
                operator: filterOperator,
                origin: filterOrigin || undefined,
                toMs: filterToMs,
                value: filterValueN,
            }),
        [
            history,
            effectiveFilterAccount,
            filterMetric,
            filterOperator,
            filterOrigin,
            filterFromMs,
            filterToMs,
            filterValueN,
        ],
    );
    useEffect(() => {
        writeStoredFilters(storageKey, {
            account: filterAccount,
            from: filterFromDate,
            origin: filterOrigin,
            to: filterToDate,
            ...(filterValue !== ""
                ? {
                      metric: filterMetric,
                      operator: filterOperator,
                      value: filterValue,
                  }
                : {}),
        });
    }, [
        filterAccount,
        filterFromDate,
        filterMetric,
        filterOperator,
        filterOrigin,
        filterToDate,
        filterValue,
        storageKey,
    ]);

    const tradeCountByAccount = useMemo(() => {
        const perAccount = new Map<string, number>();
        for (const trade of history) {
            perAccount.set(
                trade.account,
                (perAccount.get(trade.account) ?? 0) + 1,
            );
        }
        return perAccount;
    }, [history]);
    const accountOptions = useMemo(
        () =>
            accounts.map((account) => ({
                name: account.name?.trim() || account.slug,
                slug: account.slug,
            })),
        [accounts],
    );

    return (
        <Box>
            <Box
                sx={{
                    alignItems: { xs: "stretch", sm: "center" },
                    display: "flex",
                    flexDirection: { xs: "column", sm: "row" },
                    gap: 1,
                    justifyContent: "space-between",
                    mb: 1.5,
                }}
            >
                <Box
                    sx={{
                        alignItems: { xs: "stretch", sm: "center" },
                        display: "flex",
                        flexDirection: { xs: "column", sm: "row" },
                        flexWrap: "wrap",
                        gap: 1,
                    }}
                >
                    <TextField
                        label="Account"
                        select
                        size="small"
                        sx={{ minWidth: { xs: "100%", sm: 170 } }}
                        value={effectiveFilterAccount}
                        onChange={(event) =>
                            setFilterAccount(event.target.value)
                        }
                    >
                        <MenuItem value="">
                            All accounts ({history.length})
                        </MenuItem>
                        {accountOptions.map((account) => (
                            <MenuItem key={account.slug} value={account.slug}>
                                {`${account.name} (${
                                    tradeCountByAccount.get(account.slug) ?? 0
                                })`}
                            </MenuItem>
                        ))}
                    </TextField>
                    <TextField
                        label="Opened by"
                        select
                        size="small"
                        sx={{ minWidth: { xs: "100%", sm: 130 } }}
                        title="Automatic: opened by the engine. Manual: opened by you from /live."
                        value={filterOrigin}
                        onChange={(event) =>
                            setFilterOrigin(event.target.value as "" | "manual" | "auto")
                        }
                    >
                        <MenuItem value="">Anyone</MenuItem>
                        <MenuItem value="auto">Automatic</MenuItem>
                        <MenuItem value="manual">Manual</MenuItem>
                    </TextField>
                    <TextField
                        label="Entry from"
                        size="small"
                        slotProps={{ inputLabel: { shrink: true } }}
                        sx={{ width: { xs: "100%", sm: 150 } }}
                        type="date"
                        value={filterFromDate}
                        onChange={(event) =>
                            setFilterFromDate(event.target.value)
                        }
                    />
                    <TextField
                        label="Entry to"
                        size="small"
                        slotProps={{ inputLabel: { shrink: true } }}
                        sx={{ width: { xs: "100%", sm: 150 } }}
                        type="date"
                        value={filterToDate}
                        onChange={(event) =>
                            setFilterToDate(event.target.value)
                        }
                    />
                    <MetricCondition
                        metric={filterMetric}
                        metrics={TRADE_METRICS}
                        onMetricChange={setFilterMetric}
                        onOperatorChange={setFilterOperator}
                        onValueChange={setFilterValue}
                        operator={filterOperator}
                        value={filterValue}
                    />
                    {hasFilters && (
                        <Button
                            size="small"
                            onClick={() => {
                                setFilterAccount("");
                                setFilterOrigin("");
                                setFilterFromDate("");
                                setFilterToDate("");
                                setFilterMetric("entryLevel");
                                setFilterOperator("lt");
                                setFilterValue("");
                            }}
                        >
                            Clear
                        </Button>
                    )}
                </Box>
                <Box
                    sx={{
                        alignItems: "center",
                        display: "flex",
                        flexShrink: 0,
                        gap: 0.5,
                        justifyContent: "flex-end",
                    }}
                >
                    {hasFilters && (
                        <Typography
                            color="text.secondary"
                            sx={{ mr: 0.5 }}
                            variant="body2"
                        >
                            Showing {filteredHistory.length} of {history.length}{" "}
                            trades
                        </Typography>
                    )}
                    <Tooltip title="Copy the filtered trades' entry feature snapshots as a JSON array">
                        <span>
                            <IconButton
                                aria-label="Copy filtered entry features"
                                disabled={filteredHistory.length === 0}
                                onClick={() => {
                                    const features = filteredHistory
                                        .map(
                                            (trade) =>
                                                trade.strategy?.entry?.feature,
                                        )
                                        .filter((f) => f !== undefined);
                                    void navigator.clipboard
                                        .writeText(JSON.stringify(features))
                                        .then(() =>
                                            enqueueSnackbar(
                                                `Copied ${features.length} entry features`,
                                                { variant: "success" },
                                            ),
                                        )
                                        .catch(() =>
                                            enqueueSnackbar(
                                                "Failed to copy entry features",
                                                { variant: "error" },
                                            ),
                                        );
                                }}
                                size="small"
                            >
                                <ContentCopyIcon fontSize="small" />
                            </IconButton>
                        </span>
                    </Tooltip>
                    <span ref={setViewSlot} />
                </Box>
            </Box>
            <TradeTableViewSlotContext.Provider value={viewSlot}>
                {children(filteredHistory)}
            </TradeTableViewSlotContext.Provider>
        </Box>
    );
}
