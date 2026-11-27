import type { RuntimeAccountConfig } from "../runtime/types";

/**
 * Minimal account identity every data tool may return: no description (it
 * can hold personal details) and no credentials.
 */
export interface RuntimeMcpAccountIdentity {
  slug: string;
  name: string;
  type: RuntimeAccountConfig["type"];
}

/** Identity plus the operator's switches and notes for the account. */
export interface RuntimeMcpAccountProfile extends RuntimeMcpAccountIdentity {
  /**
   * The account's New entries switch: false stops new positions only —
   * open positions are still managed.
   */
  entriesEnabled: boolean;
  /** The account's Accounting switch: whether it counts in balances, history and finance. */
  accountingEnabled: boolean;
  /** Operator-written strategy notes; empty when none. */
  strategyNotes: string;
}

// PROD:MCP_ACCOUNT_IDENTITY_REDACTION
function identity(account: RuntimeAccountConfig): RuntimeMcpAccountIdentity {
  return {
    name: account.name ?? account.slug,
    slug: account.slug,
    type: account.type,
  };
}

function profile(account: RuntimeAccountConfig): RuntimeMcpAccountProfile {
  return {
    ...identity(account),
    accountingEnabled: account.accountingEnabled,
    entriesEnabled: account.enabled,
    strategyNotes: account.trading?.notes?.trim() ?? "",
  };
}

/** The one account shape every MCP tool uses, at two levels of detail. */
const runtimeMcpAccountProfile = { identity, profile } as const;

export default runtimeMcpAccountProfile;
