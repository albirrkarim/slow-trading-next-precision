import type {
  RuntimeMcpPermission,
  RuntimeMcpTokenRecord,
} from "../runtime/types";

/** Every permission flag available to an MCP token. */
export const RUNTIME_MCP_PERMISSIONS: RuntimeMcpPermission[] = [
  "tags.read",
  "tags.write",
  "coin_metadata.read",
  "coin_metadata.write",
  "coin_metadata.broadcast",
  "balance.read",
  "trade_history.read",
  "monitoring.read",
  "engine_state.read",
  "backtest.read",
  "backtest.run",
  "backtest.leaderboard.write",
];

export interface RuntimeMcpAuthenticatedToken {
  token: RuntimeMcpTokenRecord;
  permissions: Set<RuntimeMcpPermission>;
}

/** What a tool handler receives for one invocation. */
export interface RuntimeMcpToolContext {
  /** Arguments already checked against the tool's input schema. */
  args: Record<string, unknown>;
  auth: RuntimeMcpAuthenticatedToken;
}

export type RuntimeMcpToolHandler = (
  context: RuntimeMcpToolContext,
) => Promise<unknown> | unknown;

/** JSON Schema of a tool's arguments: a flat object with known properties. */
export interface RuntimeMcpInputSchema {
  type: "object";
  properties: Record<string, Record<string, unknown>>;
  required: string[];
  additionalProperties: false;
}

/**
 * One MCP tool: what it is, who may call it, what it accepts, and what it
 * does. Schema and handler live together so a tool is read in one place.
 */
export interface RuntimeMcpTool {
  name: string;
  description: string;
  /** Every listed permission is required to see and call the tool. */
  permissions: RuntimeMcpPermission[];
  inputSchema: RuntimeMcpInputSchema;
  /** True for tools that never change anything. */
  readOnly?: boolean;
  /**
   * Dev-instance-only tool: stays listed for discovery, but a call returns a
   * warning instead of running where dev tooling is disabled.
   */
  devOnly?: boolean;
  handler: RuntimeMcpToolHandler;
}
