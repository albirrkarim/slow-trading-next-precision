import type { NextApiRequest, NextApiResponse } from "next";
import path from "path";
import systemConfig from "@/lib/system/config";
import sanitize from "@/lib/system/storage/sanitize";
import { runtimeStorage } from "@/lib/system/storage";
import configHash from "@/lib/system/utils/config-hash";
import backtestResultCache from "./cache";
import backtestLeaderboards from "../leaderboards";
import type { BacktestPrecisionResult } from "../backtest/backtest-precision-types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Resolves the run's result for a save request: reloads the persisted result
 * cache when `cachePath` is provided, else accepts an inline result payload.
 */
async function resolveResult(
  body: Record<string, unknown>,
): Promise<{ cacheKey?: string; result: BacktestPrecisionResult | null }> {
  const cachePath =
    typeof body.cachePath === "string" ? body.cachePath : undefined;
  if (cachePath) {
    const cacheKey = path.basename(cachePath);
    if (!/^[0-9a-f]{64}$/.test(cacheKey)) {
      return { result: null };
    }
    return { cacheKey, result: await backtestResultCache.read(cacheKey) };
  }

  const result = body.result;
  if (
    isRecord(result) &&
    Array.isArray(result.positions) &&
    isRecord(result.balanceSnapshots)
  ) {
    return { result: result as unknown as BacktestPrecisionResult };
  }
  return { result: null };
}

export default async function backtestLeaderboardsHandler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!systemConfig.devBacktest.isEnabled()) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  if (req.method === "GET") {
    // PROD:CONFIG_HASH — this instance's saved settings, so the page can mark
    // the runs that used them and say how the others differ. Only the hashed
    // part is sent: it holds no credentials.
    const production = await runtimeStorage.catalog
      .ensure()
      .then((catalog) => ({
        // PROD:CONFIG_BACKTEST — the saved run production was copied from.
        backtestId: catalog.config.management.backtest?.id,
        config: configHash.identity(catalog.config),
        hash: configHash.of(catalog.config),
      }))
      .catch(() => undefined);
    res.json({ entries: await backtestLeaderboards.store.list(), production });
    return;
  }

  if (req.method === "POST") {
    const body = isRecord(req.body) ? req.body : {};
    if (!isRecord(body.backtestConfig)) {
      res.status(400).json({ error: '"backtestConfig" must be an object.' });
      return;
    }

    const { cacheKey, result } = await resolveResult(body);
    if (!result) {
      res.status(409).json({
        error:
          "Backtest result is not cached; run the backtest again before saving.",
      });
      return;
    }

    const entry = await backtestLeaderboards.store.save({
      // Credentials are stripped, not masked — a pasted-back config must not
      // carry placeholders that would overwrite live account keys.
      backtestConfig: sanitize.stripSecrets(body.backtestConfig),
      cacheKey,
      label: typeof body.label === "string" ? body.label : undefined,
      leaderboard: backtestLeaderboards.metrics.compute(result),
    });
    res.json({ entry });
    return;
  }

  if (req.method === "PATCH") {
    const body = isRecord(req.body) ? req.body : {};
    const id = typeof body.id === "string" ? body.id : "";
    if (!/^[0-9a-f]{12}$/.test(id)) {
      res.status(400).json({ error: '"id" must be a 12-char entry hash.' });
      return;
    }
    if (typeof body.favorite !== "boolean") {
      res.status(400).json({ error: '"favorite" must be a boolean.' });
      return;
    }
    const entry = await backtestLeaderboards.store.setFavorite(
      id,
      body.favorite,
    );
    if (!entry) {
      res.status(404).json({ error: "Leaderboard entry not found." });
      return;
    }
    res.json({ entry });
    return;
  }

  if (req.method === "DELETE") {
    const body = isRecord(req.body) ? req.body : req.query;
    const id = typeof body.id === "string" ? body.id : "";
    if (!/^[0-9a-f]{12}$/.test(id)) {
      res.status(400).json({ error: '"id" must be a 12-char entry hash.' });
      return;
    }
    const removed = await backtestLeaderboards.store.remove(id);
    if (!removed) {
      res.status(404).json({ error: "Leaderboard entry not found." });
      return;
    }
    res.json({ ok: true });
    return;
  }

  res.setHeader("Allow", ["DELETE", "GET", "PATCH", "POST"]);
  res.status(405).end(`Method ${req.method} Not Allowed`);
}
