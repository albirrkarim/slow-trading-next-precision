/**
 * Composition root of the PRECISION MCP server: the system layer's tools
 * plus the tool families owned by dev tooling. Everything that serves or
 * describes the server (the MCP route, the token settings API, tests)
 * imports it from here, so they all see the same tool list.
 */
import backtestMcp from "@/lib/dev/backtestPrecision/mcp-tools";
import coinMcp from "@/lib/dev/coins/mcp";
import { runtimeMcp } from "@/lib/system/mcp";

runtimeMcp.tools.register([...coinMcp.tools, ...backtestMcp.tools]);

export default runtimeMcp;
