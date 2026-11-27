import runtimeMcpIdentity from "./identity";
import mcpSchema from "./schema";
import type {
  RuntimeMcpAuthenticatedToken,
  RuntimeMcpTool,
  RuntimeMcpToolHandler,
} from "./types";

const DEV_ONLY_WARNING =
  "Backtest tools are only available on the local dev instance — connect to the localhost MCP endpoint.";

/** Registered tools by name, in registration order. */
const tools = new Map<string, RuntimeMcpTool>();
/** Test seam: handlers standing in for a tool's own. */
const overrides = new Map<string, RuntimeMcpToolHandler>();

/** Adds tools to the server. A name can be registered once. */
function register(entries: readonly RuntimeMcpTool[]): void {
  for (const tool of entries) {
    if (tools.has(tool.name)) {
      throw new Error(`MCP tool "${tool.name}" is already registered.`);
    }
    tools.set(tool.name, tool);
  }
}

/** True when the token holds every permission the tool requires. */
function allows(auth: RuntimeMcpAuthenticatedToken, tool: RuntimeMcpTool): boolean {
  return tool.permissions.every((permission) => auth.permissions.has(permission));
}

/** The tools a token may call, in MCP `tools/list` form. */
function list(auth: RuntimeMcpAuthenticatedToken) {
  const appName = runtimeMcpIdentity.getAppName();
  return [...tools.values()]
    .filter((tool) => allows(auth, tool))
    .map((tool) => ({
      name: tool.name,
      description: `PRECISION app "${appName}". ${tool.description}`,
      inputSchema: tool.inputSchema,
      _meta: { "precision/appName": appName },
      annotations: {
        readOnlyHint: tool.readOnly === true,
        destructiveHint: tool.readOnly !== true,
      },
    }));
}

/** Every tool with the permissions it needs, for the settings screen. */
function catalog() {
  return [...tools.values()].map((tool) => ({
    description: tool.description,
    name: tool.name,
    permissions: tool.permissions,
    readOnly: tool.readOnly === true,
  }));
}

/**
 * Runs one tool call: resolves the tool, checks the token's permissions and
 * the dev gate, validates the arguments, then hands over to the handler.
 */
async function call(params: {
  auth: RuntimeMcpAuthenticatedToken;
  name: string;
  arguments: Record<string, unknown>;
  /** Composition-root gate value for devOnly tools. */
  devToolsEnabled?: boolean;
}): Promise<unknown> {
  const tool = tools.get(params.name);
  if (!tool) {
    throw new Error(`Unknown MCP tool: ${params.name}`);
  }
  const missing = tool.permissions.filter(
    (permission) => !params.auth.permissions.has(permission),
  );
  if (missing.length > 0) {
    throw new Error(`MCP token is missing permission: ${missing.join(", ")}`);
  }

  // BTEST:MCP_DEV_GATE — dev-only tools stay listed for discovery but warn
  // instead of running on instances where dev tooling is disabled.
  if (tool.devOnly && params.devToolsEnabled !== true) {
    return { warning: DEV_ONLY_WARNING };
  }

  const args = params.arguments ?? {};
  // PROD:MCP_ARGUMENT_VALIDATION
  mcpSchema.validate(tool.inputSchema, args);

  const handler = overrides.get(tool.name) ?? tool.handler;
  return handler({ args, auth: params.auth });
}

/** Replaces one tool's handler until `resetOverrides` (tests only). */
function overrideHandler(name: string, handler: RuntimeMcpToolHandler): void {
  overrides.set(name, handler);
}

function resetOverrides(): void {
  overrides.clear();
}

/** The MCP tool registry: what is registered, who may call it, and dispatch. */
const runtimeMcpRegistry = {
  call,
  catalog,
  list,
  overrideHandler,
  register,
  resetOverrides,
} as const;

export default runtimeMcpRegistry;
