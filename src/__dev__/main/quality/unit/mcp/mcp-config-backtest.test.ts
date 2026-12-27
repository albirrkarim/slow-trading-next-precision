import fs from "fs-extra";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import runtimeMcpConfigBacktest from "@/lib/system/mcp/config-backtest";
import configBacktest from "@/lib/system/runtime/config-backtest";
import { runtimeStorage } from "@/lib/system/storage";
import configHash from "@/lib/system/utils/config-hash";

// PROD:CONFIG_BACKTEST, PROD:MCP_CONFIG_BACKTEST

const settings = {
  accounts: [{ enabled: true, slug: "1", trading: { takeProfitPercent: 1.1 }, type: "binance" }],
  management: { name: "Run", symbols: ["BTC"] },
  runtime: { autoEntryEnabled: true },
};
const entry = {
  backtestConfig: { name: "production v1", range: "1year", settings },
  cacheKey: "abc",
  favorite: true,
  id: "5017bf78d58e",
  label: "production v1 ",
  leaderboard: { gainPct: 16.36, winRate: 95.74 },
  t: 1798343633697,
};

describe("config backtest reference", () => {
  it("is the leaderboard entry without its settings, plus the settings' config hash", () => {
    const reference = configBacktest.fromEntry(entry);
    expect(reference).toEqual({
      backtestConfig: { name: "production v1", range: "1year" },
      cacheKey: "abc",
      favorite: true,
      hash: configHash.of(settings),
      hv: configHash.version,
      id: "5017bf78d58e",
      label: "production v1",
      leaderboard: entry.leaderboard,
      t: 1798343633697,
    });
    expect(configBacktest.normalize({ id: "x" })).toBeUndefined();
    expect(configBacktest.normalize(null)).toBeUndefined();
  });

  it("copy config carries the run, and the reference never changes the config hash", () => {
    const copied = configBacktest.attach(settings, entry);
    expect(copied.management).toMatchObject({ backtest: { id: entry.id }, name: "Run" });
    expect(configHash.of(copied)).toBe(configHash.of(settings));
  });

  it("the Runner, Auto Entry and Auto Exit switches are not hashed; how it trades still is", () => {
    const withRuntime = (runtime: Record<string, unknown>) => ({ ...settings, runtime: { ...settings.runtime, ...runtime } });
    const base = configHash.of(withRuntime({ autoEntryEnabled: true, autoExitEnabled: true, runnerEnabled: true }));
    expect(configHash.of(withRuntime({ autoEntryEnabled: false, autoExitEnabled: false, runnerEnabled: false }))).toBe(base);
    expect(configHash.of(settings)).toBe(base);
    expect(configHash.of(withRuntime({ entrySignalBypass: true }))).not.toBe(configHash.of(withRuntime({ entrySignalBypass: false })));
    expect(configHash.of(withRuntime({ autoEntryDailyPnlLimitUSDT: -30 }))).not.toBe(
      configHash.of(withRuntime({ autoEntryDailyPnlLimitUSDT: -50 })),
    );
  });

  it("a hash made by an older hash recipe is not compared", () => {
    const reference = configBacktest.fromEntry(entry)!;
    expect(configBacktest.current(reference)).toBe(reference);
    // Saved before recipe versions existed: version 1.
    const { hv: _hv, ...old } = reference;
    expect(configBacktest.current(old)).toEqual({ ...old, hash: undefined });
    expect(configBacktest.current(old)).not.toHaveProperty("hash");
    expect(runtimeMcpConfigBacktest.statusOf(configBacktest.current(old), "zzzzz")).toBe("linked");
    // The version survives a save, and is dropped with a missing hash.
    expect(configBacktest.normalize(reference)?.hv).toBe(configHash.version);
    expect(configBacktest.normalize({ ...reference, hash: undefined })).not.toHaveProperty("hv");
    expect(configBacktest.current(undefined)).toBeUndefined();
  });

  it("a saved run drops an older run's reference from its settings", () => {
    const carried = { range: "2year", settings: configBacktest.attach(settings, entry) };
    expect(configBacktest.strip(carried)).toEqual({ range: "2year", settings });
    const plain = { range: "2year", settings };
    expect(configBacktest.strip(plain)).toBe(plain);
  });

  it("status: linked while the hash is unchanged, changed after an edit, none without a run", () => {
    const reference = configBacktest.fromEntry(entry);
    expect(runtimeMcpConfigBacktest.statusOf(reference, reference?.hash)).toBe("linked");
    expect(runtimeMcpConfigBacktest.statusOf(reference, "zzzzz")).toBe("changed");
    expect(runtimeMcpConfigBacktest.statusOf({ ...reference!, hash: undefined }, "zzzzz")).toBe("linked");
    expect(runtimeMcpConfigBacktest.statusOf(undefined, "zzzzz")).toBe("none");
  });
});

describe("config backtest reference storage", () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "config-backtest-"));
    process.env.PERSISTENT_STORAGE_ROOT = tmpRoot;
    await runtimeStorage.catalog.ensure();
  });

  afterEach(async () => {
    delete process.env.PERSISTENT_STORAGE_ROOT;
    await fs.remove(tmpRoot);
  });

  it("saves the reference, keeps it when the key is absent, removes it on null, and MCP reads it", async () => {
    const reference = configBacktest.fromEntry(entry)!;
    const before = configHash.of((await runtimeStorage.catalog.load()).config);

    await runtimeStorage.catalog.update({ config: { backtest: { ...reference, backtestConfig: entry.backtestConfig } } });
    let saved = (await runtimeStorage.catalog.load()).config;
    expect(saved.management.backtest).toEqual(reference);
    expect(configHash.of(saved)).toBe(before);

    await runtimeStorage.catalog.update({ config: { name: "Renamed" } });
    saved = (await runtimeStorage.catalog.load()).config;
    expect(saved.management.backtest?.id).toBe(entry.id);

    const read = await runtimeMcpConfigBacktest.read({ instanceName: "test" });
    expect(read).toMatchObject({ backtest: { id: entry.id }, configHash: before, instanceName: "test", status: "changed" });

    await runtimeStorage.catalog.update({ config: { backtest: null as never } });
    expect((await runtimeStorage.catalog.load()).config.management.backtest).toBeUndefined();
    expect((await runtimeMcpConfigBacktest.read({ instanceName: "test" })).status).toBe("none");
  });
});
