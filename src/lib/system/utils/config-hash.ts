/**
 * PROD:CONFIG_HASH — a short fingerprint of the trading settings, so a
 * backtest run and a running instance can be told apart or matched at a
 * glance. Two configs with the same hash trade the same way; anything that
 * does not change how the engine trades is left out, so renaming an account
 * or rotating an API key keeps the hash. Pure: the same function runs on the
 * server (dashboard state) and in the browser (leaderboard, Backup tab).
 *
 * Hashed: `management` except its name, description, safe-haven targets and
 * backtest reference;
 * `runtime` except the Runner, Auto Entry and Auto Exit switches (they say
 * whether the instance trades now, not how), the sandbox switch,
 * notifications, MCP tokens, withdrawals, safe haven and the PnL history
 * bucket; and, for each ENABLED
 * account, its slug, type, sandbox starting balance and Trading settings
 * (without notes); not its credentials, name, or exchange position mode,
 * which are account setup. A disabled account does not trade,
 * so it is not hashed: switching an account off changes the hash, editing a
 * disabled one does not.
 */

/** Management fields that do not change how the engine trades. */
const MANAGEMENT_SKIP = new Set([
  "name",
  "description",
  "safePercentPerMonth",
  "safeUSDTPerMonth",
  "minimalAssetOnTrade",
  // PROD:CONFIG_BACKTEST — the run the config was copied from is a label.
  "backtest",
]);
/** Runtime fields that do not change how the engine trades. */
const RUNTIME_SKIP = new Set([
  // "Do I want it trading now": an operating switch, not a trading setting.
  "runnerEnabled",
  "autoEntryEnabled",
  "autoExitEnabled",
  "sandboxEnabled",
  "notification",
  "mcp",
  "withdrawal",
  "safeHaven",
  "pnlHistoryBucketMinutes",
]);
/** Trading fields that are free text. */
const TRADING_SKIP = new Set(["notes"]);

const HASH_LENGTH = 5;
/**
 * The recipe's version. Raise it whenever what is hashed changes: a hash
 * stored under an older recipe (`management.backtest.hash`) can then be told
 * apart instead of reading as "the settings changed".
 * 1: first recipe. 2: Runner, Auto Entry and Auto Exit left out.
 */
const VERSION = 2;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The record without the skipped keys and without undefined or null values. */
function pick(value: unknown, skip: ReadonlySet<string>): Record<string, unknown> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([key, item]) => !skip.has(key) && item !== undefined && item !== null),
  );
}

/**
 * The part of a settings config (`{ management, runtime, accounts }`) that
 * decides how the engine trades, in a canonical form: coins upper-cased and
 * sorted, enabled accounts sorted by slug. Undefined when `settings` is not
 * a settings config.
 */
function identity(settings: unknown): Record<string, unknown> | undefined {
  if (!isRecord(settings) || !isRecord(settings.management) || !Array.isArray(settings.accounts)) return undefined;
  const management = pick(settings.management, MANAGEMENT_SKIP);
  if (Array.isArray(management.symbols)) {
    management.symbols = [...new Set(management.symbols.map((symbol) => String(symbol).trim().toUpperCase()))].sort();
  }
  const accounts = settings.accounts
    .filter((account): account is Record<string, unknown> => isRecord(account) && account.enabled === true)
    .map((account): Record<string, unknown> => ({
      ...pick(
        {
          sandboxBalance: isRecord(account.sandbox) ? account.sandbox.initialBalanceUSDT : undefined,
          slug: account.slug,
          type: account.type,
        },
        new Set(),
      ),
      trading: pick(account.trading, TRADING_SKIP),
    }))
    .sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
  return { accounts, management, runtime: pick(settings.runtime, RUNTIME_SKIP) };
}

/** Serializes with sorted object keys, so field order never changes the hash. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
    .join(",")}}`;
}

/* eslint-disable no-bitwise -- cyrb53 mixes 32-bit integers; the hash must be identical in Node and the browser. */
/** 53-bit string hash (cyrb53): fast, well mixed, and the same in Node and the browser. */
function hash53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
/* eslint-enable no-bitwise */

/**
 * The config's hash: 5 lowercase letters and digits. Undefined when
 * `settings` is not a settings config.
 */
function of(settings: unknown): string | undefined {
  const core = identity(settings);
  if (!core) return undefined;
  return hash53(stableStringify(core)).toString(36).padStart(HASH_LENGTH, "0").slice(-HASH_LENGTH);
}

/** Every leaf of the identity as `path → value`; a list of plain values is one leaf. */
function flatten(value: unknown, path: string, out: Map<string, string>): void {
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item !== "object" || item === null)) {
      out.set(path, value.join(", "));
      return;
    }
    value.forEach((item, index) => {
      flatten(item, `${path}.${index + 1}`, out);
    });
    return;
  }
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) flatten(item, path ? `${path}.${key}` : key, out);
    return;
  }
  out.set(path, String(value));
}

export interface ConfigDifference {
  /** Where the settings differ, e.g. `accounts.2.trading.takeProfitPercent`. */
  path: string;
  /** The value in the first config; undefined when it has none. */
  a?: string;
  /** The value in the second config; undefined when it has none. */
  b?: string;
}

/**
 * The hashed settings two configs disagree on, by path. Empty when their
 * hashes are equal, or when either is not a settings config.
 */
function diff(a: unknown, b: unknown): ConfigDifference[] {
  return diffIdentities(identity(a), identity(b));
}

/** `diff` for two configs already reduced with `identity` (one may come from the server). */
function diffIdentities(left: unknown, right: unknown): ConfigDifference[] {
  if (!isRecord(left) || !isRecord(right) || !Array.isArray(left.accounts) || !Array.isArray(right.accounts)) return [];
  const leaves = (core: Record<string, unknown>, other: Record<string, unknown>) => {
    const out = new Map<string, string>();
    const otherSlugs = new Set((other.accounts as { slug?: unknown }[]).map((account) => String(account.slug)));
    for (const account of core.accounts as Record<string, unknown>[]) {
      const slug = String(account.slug);
      // An account only one side trades is one difference, not one per setting.
      if (otherSlugs.has(slug)) flatten(account, `accounts.${slug}`, out);
      else out.set(`accounts.${slug}`, "enabled");
    }
    flatten(core.management, "management", out);
    flatten(core.runtime, "runtime", out);
    return out;
  };
  const leftLeaves = leaves(left, right);
  const rightLeaves = leaves(right, left);
  const paths = [...new Set([...leftLeaves.keys(), ...rightLeaves.keys()])].sort();
  return paths
    .filter((path) => leftLeaves.get(path) !== rightLeaves.get(path))
    .map((path) => ({ a: leftLeaves.get(path), b: rightLeaves.get(path), path }));
}

/** "management.symbols: AAVE, BTC → AAVE, BTC, ETH" — one difference in words. */
function describe(difference: ConfigDifference, limit = 48): string {
  const short = (value: string | undefined) =>
    value === undefined ? (difference.path.startsWith("accounts.") && !difference.path.includes(".", 9) ? "off" : "not set") : value.length > limit ? `${value.slice(0, limit)}…` : value;
  return `${difference.path}: ${short(difference.a)} → ${short(difference.b)}`;
}

const configHash = { describe, diff, diffIdentities, identity, of, version: VERSION } as const;

export default configHash;
