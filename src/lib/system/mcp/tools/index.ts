import type { RuntimeMcpTool } from "../types";
import balanceTools from "./balance";
import engineStateTools from "./engine-state";
import historyTools from "./history";
import monitoringTools from "./monitoring";
import treasuryTools from "./treasury";

/** Tools the system layer owns, in the order clients list them. */
const systemTools: RuntimeMcpTool[] = [
  ...balanceTools,
  ...treasuryTools,
  ...historyTools,
  ...monitoringTools,
  ...engineStateTools,
];

export default systemTools;
