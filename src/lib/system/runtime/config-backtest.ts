/**
 * PROD:CONFIG_BACKTEST — `management.backtest`: the saved backtest run a
 * settings config was copied from, kept with the config so the instance can
 * say which backtest stands behind it and what that run scored. It is a
 * label, not a setting: the engine never reads it and the config hash leaves
 * it out. Pure, so the browser (leaderboard copy) and the server share it.
 */
import configHash from "../utils/config-hash";
import type { RuntimeConfigBacktest } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A valid reference in its stored shape, or undefined. The run's own
 * `settings` are dropped from `backtestConfig`: they are the config the
 * reference sits in, so keeping them would nest the config inside itself.
 */
function normalize(value: unknown): RuntimeConfigBacktest | undefined {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) return undefined;
  if (!isRecord(value.leaderboard)) return undefined;
  const { settings: _settings, ...run } = isRecord(value.backtestConfig) ? value.backtestConfig : {};
  return {
    id: value.id.trim(),
    t: Number(value.t) || 0,
    ...(typeof value.label === "string" && value.label.trim() ? { label: value.label.trim() } : {}),
    ...(value.favorite === true ? { favorite: true } : {}),
    ...(typeof value.cacheKey === "string" && value.cacheKey ? { cacheKey: value.cacheKey } : {}),
    ...(typeof value.hash === "string" && value.hash ? { hash: value.hash } : {}),
    ...(typeof value.hash === "string" && value.hash && Number(value.hv) > 1 ? { hv: Number(value.hv) } : {}),
    backtestConfig: run,
    leaderboard: value.leaderboard,
  };
}

/**
 * The reference for one saved leaderboard entry: the entry without its
 * settings, plus the config hash of those settings, so the instance can tell
 * later whether its settings have changed since the run.
 */
function fromEntry(entry: unknown): RuntimeConfigBacktest | undefined {
  const reference = normalize(entry);
  if (!reference || !isRecord(entry)) return reference;
  const settings = isRecord(entry.backtestConfig) ? entry.backtestConfig.settings : undefined;
  const hash = configHash.of(settings);
  const { hash: _hash, hv: _hv, ...rest } = reference;
  return hash ? { ...rest, hash, hv: configHash.version } : rest;
}

/**
 * The reference as it compares today: its `hash` is dropped when an older
 * config-hash recipe made it, because that hash differs from the running
 * config's for a reason other than the settings having changed.
 */
function current(reference: RuntimeConfigBacktest | undefined): RuntimeConfigBacktest | undefined {
  if (!reference?.hash || (reference.hv ?? 1) === configHash.version) return reference;
  const { hash: _hash, hv: _hv, ...rest } = reference;
  return rest;
}

/**
 * A run's settings with `management.backtest` set to the run itself: what
 * "Copy config" on a leaderboard row puts on the clipboard. Settings that
 * are not a settings config are returned unchanged.
 */
function attach<T>(settings: T, entry: unknown): T {
  if (!isRecord(settings) || !isRecord(settings.management)) return settings;
  const { backtest: _previous, ...management } = settings.management;
  const reference = fromEntry(entry);
  return { ...settings, management: reference ? { ...management, backtest: reference } : management } as T;
}

/**
 * A backtest config without `settings.management.backtest`. A run must not
 * carry the reference of an older run: it would change the entry's identity
 * and nest one saved run inside the next.
 */
function strip<T>(backtestConfig: T): T {
  if (!isRecord(backtestConfig) || !isRecord(backtestConfig.settings)) return backtestConfig;
  const settings = backtestConfig.settings;
  if (!isRecord(settings.management) || settings.management.backtest === undefined) return backtestConfig;
  const { backtest: _backtest, ...management } = settings.management;
  return { ...backtestConfig, settings: { ...settings, management } } as T;
}

const configBacktest = { attach, current, fromEntry, normalize, strip } as const;

export default configBacktest;
