import { runtimeStorage } from "../storage";
import type { RuntimeMode } from "../storage/runtime";
import type { RuntimeHistoryPosition } from "../trading/types";
import runtimeMcpAccountProfile, {
  type RuntimeMcpAccountIdentity,
} from "./account-profile";
import runtimeMcpAccountScope from "./account-scope";

export interface RuntimeMcpCombinedHistory {
  accounts: RuntimeMcpAccountIdentity[];
  activeMode: RuntimeMode;
  closed: RuntimeHistoryPosition[];
  mode: RuntimeMode;
  open: RuntimeHistoryPosition[];
}

/** Accepts LINK, LINK_USDT, or LINKUSDT and returns the base symbol. */
function normalizeSymbol(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/_?USDT$/, "");
}

/**
 * Reads closed and optional open positions across every account included in
 * accounting. The history files are read once and then narrowed by account:
 * one symbol file when `symbol` is given, only rows closed inside
 * `closedRange` when it is given, otherwise everything.
 */
async function read(params: {
  defaultMode: "active" | RuntimeMode;
  includeOpenPositions: boolean;
  requestedMode: unknown;
  symbol?: string;
  /** Half-open closing-time window in ms: `[startMs, endExclusiveMs)`. */
  closedRange?: { startMs: number; endExclusiveMs: number };
}): Promise<RuntimeMcpCombinedHistory> {
  // PROD:MULTI_ACCOUNT_COMBINED_MCP_DATA
  const scope = await runtimeMcpAccountScope.resolve({
    defaultMode: params.defaultMode,
    requestedMode: params.requestedMode,
  });
  const slugs = new Set(scope.accounts.map((account) => account.slug));
  const symbol = normalizeSymbol(params.symbol);
  const range = params.closedRange;

  let rows: Awaited<ReturnType<typeof runtimeStorage.history.readSymbol>>;
  if (symbol) {
    rows = await runtimeStorage.history.readSymbol(scope.mode, symbol);
  } else if (range) {
    rows = await runtimeStorage.history.readRange({
      endTime: range.endExclusiveMs,
      mode: scope.mode,
      startTime: range.startMs,
    });
  } else {
    rows = await runtimeStorage.history.readAll(scope.mode);
  }
  const closed = rows
    .filter((position) => {
      if (!slugs.has(position.account)) return false;
      if (symbol && position.symbol !== symbol) return false;
      if (!range) return true;
      const closedAt = Number(position.closed?.t);
      return closedAt >= range.startMs && closedAt < range.endExclusiveMs;
    })
    .map((position) => ({ ...position, mode: scope.mode }));

  let open: RuntimeHistoryPosition[] = [];
  if (params.includeOpenPositions) {
    const states = await runtimeMcpAccountScope.loadAccountStates(scope);
    open = states
      .flatMap(({ modeState }) =>
        modeState.positions
          .filter((position) => !position.closed)
          .map((position) => ({ ...position, mode: scope.mode })),
      )
      .filter((position) => !symbol || position.symbol === symbol)
      .sort((left, right) => left.opened.t - right.opened.t);
  }

  return {
    accounts: scope.accounts.map(runtimeMcpAccountProfile.identity),
    activeMode: scope.activeMode,
    closed,
    mode: scope.mode,
    open,
  };
}

const runtimeMcpHistory = { read } as const;

export default runtimeMcpHistory;
