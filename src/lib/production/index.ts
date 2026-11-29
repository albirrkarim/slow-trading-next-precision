import adapter from "./adapter";
import alerts from "./alerts";
import clock from "./clock";
import factory from "./factory";
import manual from "./manual";
import manualLoop from "./manual-loop";
import pendingEntries from "./pending-entries";
import singleton from "./singleton";
import staleLivePositions from "./stale-positions";
import state from "./state";
import precisionTestCase from "./precision-test-case";

/** Grouped production composition API for instrumentation and runtime setup. */
const production = {
  adapter,
  alerts,
  clock,
  factory,
  manual,
  manualLoop,
  pendingEntries,
  runtime: singleton,
  staleLivePositions,
  state,
  precisionTestCase,
};

export default production;
export { production };
export type { RuntimeManualPassResult } from "./manual";
export type { StaleLivePosition, StaleLiveScan } from "./stale-positions";
export type {
  ProductionAdapterOptions,
  ProductionMarket,
  ProductionRuntimeFactory,
  ProductionStateOptions,
} from "./types";
export type {
  PrecisionTestCase,
  PrecisionTestCaseMode,
  PrecisionTestCaseRecordingState,
  PrecisionTestCaseResult,
  PrecisionTestCaseStatus,
} from "./precision-test-case";
