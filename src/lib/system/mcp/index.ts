import runtimeMcpIdentity from "./identity";
import runtimeMcpRegistry from "./registry";
import runtimeMcpTokens from "./tokens";
import systemTools from "./tools";
import { RUNTIME_MCP_PERMISSIONS } from "./types";

// The system layer's own tools are always part of the server; tool families
// owned by other layers are added by the composition root (`@/lib/mcp-server`).
runtimeMcpRegistry.register(systemTools);

const runtimeMcp = {
  identity: runtimeMcpIdentity,
  permissions: RUNTIME_MCP_PERMISSIONS,
  tokens: runtimeMcpTokens,
  tools: runtimeMcpRegistry,
} as const;

export default runtimeMcp;
export { runtimeMcp };
export { RUNTIME_MCP_PERMISSIONS } from "./types";
export type {
  RuntimeMcpAuthenticatedToken,
  RuntimeMcpTool,
  RuntimeMcpToolContext,
  RuntimeMcpToolHandler,
} from "./types";
