import type { RuntimeAccountConfig } from "@/lib/system/runtime";
import blackSwan from "@/lib/system/trading/black-swan";
import type { RuntimeContext, RuntimeDecision } from "../types";
import averaging from "./averaging";
import entry from "./entry";

/** The resolved account, or why the common checks refuse the decision. */
type CommonResult =
  | { account: RuntimeAccountConfig; reason?: undefined }
  | { account?: undefined; reason: string };

/**
 * Shared checks every decision passes before family policy: account exists
 * in the runtime config, non-manual decisions need the runner toggle, exits
 * need autoExitEnabled (or a forced control flag), and black-swan
 * protection blocks entries and averaging including forced ones.
 */
function commonResult(
  decision: RuntimeDecision,
  context: RuntimeContext,
): CommonResult {
  const state = context.state;
  const account = state.config.accounts.find(
    (item) => item.slug === decision.accountSlug,
  );
  if (!account) {
    return { reason: `Account ${decision.accountSlug} is not configured.` };
  }

  const manual =
    decision.type === "entry" || decision.type === "pairEntry"
      ? Boolean(decision.manual)
      : decision.type === "exit"
        ? Boolean(decision.position.control?.forceExit)
        : false;

  if (!manual && !state.config.runtime.runnerEnabled) {
    return { reason: "The runner is turned off." };
  }

  if (decision.type === "exit") {
    return manual || state.config.runtime.autoExitEnabled
      ? { account }
      : { reason: "Automatic exit is turned off." };
  }

  // Black Swan protection blocks entries and averaging — including forced
  // ones — while the flag is set on the runtime state.
  const blackSwanProtective = state.blackSwanStatus
    ? blackSwan.state.isProtective(state.blackSwanStatus)
    : state.blackSwanProtective;
  if (blackSwanProtective) {
    return { reason: "Black Swan protection is active." };
  }

  return { account };
}

/**
 * The common checks as "account or null". Exposed so a strategy-provided
 * `guard.allows` recomposes shared behavior instead of reimplementing it.
 */
function common(
  decision: RuntimeDecision,
  context: RuntimeContext,
): RuntimeAccountConfig | null {
  return commonResult(decision, context).account ?? null;
}

/**
 * Why the shared gate refuses a decision, in plain words, or undefined when
 * it passes. Same checks as `allows`; operator surfaces show it instead of
 * a bare "declined".
 */
function explain(
  decision: RuntimeDecision,
  context: RuntimeContext,
): string | undefined {
  const result = commonResult(decision, context);
  if (!result.account) return result.reason;
  if (decision.type === "exit") return undefined;
  if (decision.type === "averaging") {
    return averaging.allows(decision, context)
      ? undefined
      : "Averaging is not allowed for this position.";
  }
  return entry.reason(decision, context, result.account);
}

/**
 * Shared action approval gate between a produced candidate and
 * `adapter.onAction` — identical policy for backtest, sandbox, and live. It
 * reads only the runtime state, so each environment feeds its inputs through
 * `state` (daily-PnL accumulator, black-swan flag, entry cutoff) instead of
 * re-implementing the checks. Environment-specific live-IO rechecks attach
 * as `adapter.onActionEnvGuard` after this gate.
 */
function allows(decision: RuntimeDecision, context: RuntimeContext): boolean {
  return explain(decision, context) === undefined;
}

const guard = {
  allows,
  common,
  explain,
  entry,
  averaging,
  dailyPnl: entry.dailyPnl,
} as const;

export default guard;
