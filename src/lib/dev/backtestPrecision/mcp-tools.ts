import mcpSchema from "@/lib/system/mcp/schema";
import type { RuntimeMcpTool } from "@/lib/system/mcp/types";

import handlers from "./mcp";

/**
 * Backtest and feature-gate tools. Every one is devOnly: listed everywhere
 * for discovery, runnable only where dev tooling is enabled.
 */
const tools: RuntimeMcpTool[] = [
  {
    name: "backtest_config_template",
    description:
      "LOCALHOST DEV INSTANCE ONLY. Read the dashboard's current backtest input as a BacktestTestCase plus per-symbol dataset coverage (first/last available day). Clone and mutate it for backtest_precision_run; coverage bounds show the effective range each symbol can actually backtest.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object({}),
    handler: () => handlers.configTemplate(),
  },
  {
    name: "backtest_precision_run",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} LOCALHOST DEV INSTANCE ONLY. Start a precision backtest asynchronously and return its cacheKey immediately — poll backtest_run_status until done. Identical params join the in-flight run or reuse the result cache; a different run while one is in flight returns status "busy" — wait for it and retry rather than racing parallel simulations. Shares CPU with the live engine; prefer running while paused or on the dev instance.`,
    permissions: ["backtest.run"],
    devOnly: true,
    inputSchema: mcpSchema.object(
      {
        config: {
          type: "object",
          description:
            "Runtime config (BacktestTestCase.config) — start from backtest_config_template output.",
        },
        range: {
          type: "string",
          description:
            "Named range such as 1month/6month/1year/2year, or custom with explicit startTime/endTime.",
        },
        startTime: {
          type: "number",
          description: "Custom-range start in epoch ms. Requires endTime.",
        },
        endTime: {
          type: "number",
          description: "Custom-range end in epoch ms. Requires startTime.",
        },
        upToDateKlines: {
          type: "boolean",
          description:
            "Refresh the candle dataset before running. Defaults to false.",
        },
        upToDateDecisionBacktest: {
          type: "boolean",
          description: "Bypass the saved result cache. Defaults to false.",
        },
        produceDataset: {
          type: "boolean",
          description:
            "Also capture a feature-gate dataset (dataset/<SYMBOL>.json) for feature_gate_* tools. Defaults to false.",
        },
      },
      ["config", "range"],
    ),
    handler: ({ args }) => handlers.run(args),
  },
  {
    name: "backtest_run_status",
    description:
      "LOCALHOST DEV INSTANCE ONLY. Report a backtest run's state: running | done | failed | interrupted, plus the summary and effective dataset start/end (a symbol with a later listing date clips the whole run). Pass the cacheKey from backtest_precision_run.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object(
      {
        cacheKey: {
          type: "string",
          description: "64-char cache key returned by backtest_precision_run.",
        },
      },
      ["cacheKey"],
    ),
    handler: ({ args }) => handlers.runStatus(args),
  },
  {
    name: "backtest_result_read",
    description:
      "LOCALHOST DEV INSTANCE ONLY. Read one artifact field from a finished run — field=positions|vpoints|snapshots — with optional server-side sort (e.g. sort=pnl.netUsdt order=asc for biggest losses) and offset/limit paging. vpoints/snapshots take name=<symbol|account slug> to scope.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object(
      {
        cacheKey: { type: "string", description: "64-char cache key." },
        field: {
          type: "string",
          enum: ["positions", "vpoints", "snapshots"],
        },
        name: {
          type: "string",
          description:
            "Scope field=vpoints to a symbol or field=snapshots to an account slug.",
        },
        sort: {
          type: "string",
          description:
            "Dot-path field to sort positions by, e.g. pnl.netUsdt.",
        },
        order: { type: "string", enum: ["asc", "desc"] },
        offset: { type: "number" },
        limit: { type: "number", description: "Defaults to 100, max 1000." },
      },
      ["cacheKey", "field"],
    ),
    handler: ({ args }) => handlers.resultRead(args),
  },
  {
    name: "backtest_runs_list",
    description:
      "LOCALHOST DEV INSTANCE ONLY. List cached precision backtest runs newest-first — cacheKey, params (range, symbols), counts, summary. Use to compare trial configs without re-running.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object({
      limit: { type: "number", description: "Defaults to 20, max 100." },
    }),
    handler: ({ args }) => handlers.runsList(args),
  },
  {
    name: "backtest_trade_inspect",
    description:
      "LOCALHOST DEV INSTANCE ONLY. Inspect one trade like the chart dialog: position detail, sibling pair leg, volatility points in window, level lines, and a 1m kline window cropped to opened-/+padDays (default 7, 0=trade span only, max 30). Pass a tradeId from backtest_result_read positions.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object(
      {
        cacheKey: { type: "string", description: "64-char cache key." },
        tradeId: { type: "string", description: "Position/trade id." },
        padDays: {
          type: "number",
          description:
            "Context days around opened→closed. Defaults to 7, max 30.",
        },
      },
      ["cacheKey", "tradeId"],
    ),
    handler: ({ args }) => handlers.tradeInspect(args),
  },
  {
    name: "backtest_result_metrics",
    description:
      "LOCALHOST DEV INSTANCE ONLY. Compute the leaderboard metric set (gain, Sharpe, drawdowns, bear-market resilience, win rate) for a cached run without saving anything — preview before backtest_leaderboard_save.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object(
      {
        cacheKey: { type: "string", description: "64-char cache key." },
      },
      ["cacheKey"],
    ),
    handler: ({ args }) => handlers.resultMetrics(args),
  },
  {
    name: "backtest_leaderboard_save",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} LOCALHOST DEV INSTANCE ONLY. Save a finished run to the leaderboards — recomputes metrics server-side from the cached artifacts. Saving the same config+run overwrites the existing entry. The board is a scoreboard: only save runs that beat the existing entries on the same range — higher gain at equal-or-lower min equity and floating drawdown, or equal metrics at lower equity.`,
    permissions: ["backtest.leaderboard.write"],
    devOnly: true,
    inputSchema: mcpSchema.object(
      {
        cacheKey: { type: "string", description: "64-char cache key." },
        label: {
          type: "string",
          description:
            "Display label — prefix with your agent slug and say what changed (e.g. 'swe_2 lvl2-handoff 350+500').",
        },
      },
      ["cacheKey"],
    ),
    handler: ({ args }) => handlers.leaderboardSave(args),
  },
  {
    name: "backtest_leaderboard_list",
    description:
      "LOCALHOST DEV INSTANCE ONLY. List saved leaderboard entries newest-first with their metric sets and source cacheKeys. Pass `profile` to score and sort entries by a named weighted-metric profile (see backtest_profile_list for how scoring is measured).",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object({
      profile: {
        type: "string",
        description:
          "Optional leaderboard profile name — entries come back sorted by score (best first) with score + scoreParts fields.",
      },
    }),
    handler: ({ args }) => handlers.leaderboardList(args),
  },
  {
    name: "backtest_leaderboard_delete",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} LOCALHOST DEV INSTANCE ONLY. Delete one leaderboard entry by its 12-char id.`,
    permissions: ["backtest.leaderboard.write"],
    devOnly: true,
    inputSchema: mcpSchema.object(
      {
        id: { type: "string", description: "12-char leaderboard entry id." },
      },
      ["id"],
    ),
    handler: ({ args }) => handlers.leaderboardDelete(args),
  },
  {
    name: "backtest_profile_list",
    description:
      "LOCALHOST DEV INSTANCE ONLY. List leaderboard profiles — named weighted-metric views used to score and sort entries — with each profile's weights, the exact scoring method, and every metric leaf id available for weighting.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object({}),
    handler: () => handlers.profileList(),
  },
  {
    name: "backtest_profile_upsert",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} LOCALHOST DEV INSTANCE ONLY. Create or update a leaderboard profile by name, with an optional description. weights maps metric leaf ids (from backtest_profile_list) to signed importance — positive rewards the metric, negative penalizes it; each is min-max normalized across entries after direction correction.`,
    permissions: ["backtest.leaderboard.write"],
    devOnly: true,
    inputSchema: mcpSchema.object(
      {
        name: {
          type: "string",
          description: "Profile name — case-insensitive upsert key (1-64 chars).",
        },
        description: {
          type: "string",
          description:
            "Optional note on what the profile is for (max 300 chars). Omit to keep the saved one; pass an empty string to clear it.",
        },
        weights: {
          description:
            'Metric weights, e.g. { "leaderboard.sharpeRatio": 0.3, "leaderboard.tradesPerDay": 0.4, "minEquity": -0.1 }.',
          type: "object",
        },
      },
      ["name", "weights"],
    ),
    handler: ({ args }) => handlers.profileUpsert(args),
  },
  {
    name: "backtest_profile_delete",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} LOCALHOST DEV INSTANCE ONLY. Delete a leaderboard profile by name.`,
    permissions: ["backtest.leaderboard.write"],
    devOnly: true,
    inputSchema: mcpSchema.object(
      {
        name: { type: "string", description: "Profile name to delete." },
      },
      ["name"],
    ),
    handler: ({ args }) => handlers.profileDelete(args),
  },
  {
    name: "feature_gate_list",
    description:
      "LOCALHOST DEV INSTANCE ONLY. List registered feature-gate versions and selectable subgate ids for feature_gate_evaluate.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object({}),
    handler: () => handlers.featureGateList(),
  },
  {
    name: "feature_gate_datasets",
    description:
      "LOCALHOST DEV INSTANCE ONLY. List backtest runs that produced a feature-gate dataset (runs made with produceDataset) — cacheKey, coins, datasetSymbols, range, window, exchange/market, strategy, createdAt. Pick train/test runs by hash.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object({}),
    handler: () => handlers.featureGateDatasets(),
  },
  {
    name: "feature_gate_rows",
    description:
      "LOCALHOST DEV INSTANCE ONLY. Paginated dataset rows for one run — capture time, level sequence, missScore, captured features. Filters combine with AND: symbol, fromT/toT capture-time bounds (ms), metric/operator/value (metrics: missScore, signalLevel, reversalLevel, sequenceLength, signalPct, signalMaxUpPct, signalAgeMinutes, priceNormalized, btcPriceNormalized, vwapDistancePct, vwapStretchPct, vwapDSigma, vwapMonthDay, or a captured indicator field ind:<type>:<id>:<field> such as ind:supertrend:st1:d / ind:supertrend:st1:dPct / ind:supertrend:st1:flipAgeMin / ind:vwap:vwap_w:dSigma / ind:ema:ema200:dPct / ind:ema:ema200:sPct), sort=time|missScore|sequence with order=asc|desc. slim=true strips the heavy feature snapshot.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object(
      {
        cacheKey: {
          type: "string",
          description: "64-char hash of a run that produced a dataset.",
        },
        symbol: { type: "string", description: "Optional base symbol filter." },
        fromT: { type: "number", description: "Capture time lower bound (ms)." },
        toT: { type: "number", description: "Capture time upper bound (ms)." },
        metric: {
          type: "string",
          description: "Row/feature metric name — see tool description for the list.",
        },
        operator: { type: "string", enum: ["lt", "lte", "eq", "gte", "gt"] },
        value: { type: "number" },
        minMissScore: { type: "number" },
        sort: { type: "string", enum: ["time", "missScore", "sequence"] },
        order: { type: "string", enum: ["asc", "desc"] },
        page: { type: "number", description: "1-based; defaults to 1." },
        pageSize: { type: "number", description: "Defaults to 50." },
        slim: {
          type: "boolean",
          description: "Strip each row's captured feature snapshot.",
        },
      },
      ["cacheKey"],
    ),
    handler: ({ args }) => handlers.featureGateRows(args),
  },
  {
    name: "feature_gate_evaluate",
    description:
      "LOCALHOST DEV INSTANCE ONLY. Replay a feature-gate version over one run's dataset and return experiment metrics. For v4 or v5, enabledSubGates selects any combination of checks; omit it to use that version's defaults, or pass [] to disable all. Get valid ids and defaults from feature_gate_list. Fresh evaluation on every call — tune on a train dataset, then verify once on the test dataset.",
    permissions: ["backtest.read"],
    devOnly: true,
    readOnly: true,
    inputSchema: mcpSchema.object(
      {
        cacheKey: {
          type: "string",
          description: "64-char hash of a run that produced a dataset.",
        },
        slug: {
          type: "string",
          description: "Feature gate slug from feature_gate_list.",
        },
        enabledSubGates: {
          type: "array",
          items: { type: "string" },
          uniqueItems: true,
          description: "Optional v4/v5 subgate ids to enable. Omit for all; [] disables all. Get ids from feature_gate_list.",
        },
      },
      ["cacheKey", "slug"],
    ),
    handler: ({ args }) => handlers.featureGateEvaluate(args),
  },
];

const backtestMcp = { tools } as const;

export default backtestMcp;
