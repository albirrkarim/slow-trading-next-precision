import { describe, expect, it } from "vitest";

import type { CoinIndicators, FeatureIndicatorConfig } from "@/lib/features/indicators";
import alertCandles from "@/lib/system/alerts/candles";
import alertMessage from "@/lib/system/alerts/message";
import alertRules from "@/lib/system/alerts/rules";
import type { ManualAlertRule, ManualAlertSnapshot } from "@/lib/system/alerts/types";
import alertVPoints from "@/lib/system/alerts/vpoints";
import type { Kline } from "@/lib/system/types/market";
import vpoints from "@/lib/system/utils/vpoints";

// PROD:MANUAL_ALERT_RULES

const INDICATORS: FeatureIndicatorConfig[] = [
  { atrLength: 10, factor: 3, id: "st15", interval: "15m", type: "supertrend" },
  { id: "ema200", interval: "1h", length: 200, source: "close", type: "ema" },
  { anchor: "month", id: "vwm", interval: "5m", type: "vwap" },
];

const READINGS: CoinIndicators = {
  ema: { ema200: { v: 70 } },
  supertrend: { st15: { d: 1, l: 71 } },
  vwap: { vwm: { price: 72, stdev: 2 } },
};

function snapshot(patch: Partial<ManualAlertSnapshot> = {}): ManualAlertSnapshot {
  return { ind: READINGS, price: 73, vPoint: { l: "B", lvl: -3 }, ...patch };
}

function rule(patch: Partial<ManualAlertRule> = {}): ManualAlertRule {
  return {
    cooldownM: 60,
    id: "r1",
    if: [
      { ind: "st15", is: "up", k: "trend" },
      { ind: "ema200", k: "price", op: "above" },
    ],
    name: "SOL trend aligned",
    on: true,
    symbol: "SOL",
    when: "all",
    ...patch,
  };
}

describe("manual alert rules", () => {
  it("holds when every condition holds, or any one of them in `any` mode", () => {
    expect(alertRules.evaluate(rule(), INDICATORS, snapshot()).met).toBe(true);
    // Price back under the EMA: `all` fails, `any` still holds through the trend.
    expect(alertRules.evaluate(rule(), INDICATORS, snapshot({ price: 69 })).met).toBe(false);
    expect(alertRules.evaluate(rule({ when: "any" }), INDICATORS, snapshot({ price: 69 })).met).toBe(true);
  });

  it("never fires on missing data or without conditions", () => {
    const warming = alertRules.evaluate(rule(), INDICATORS, snapshot({ ind: undefined }));
    expect(warming.met).toBe(false);
    expect(warming.parts.map((part) => part.met)).toEqual([undefined, undefined]);
    expect(alertRules.evaluate(rule({ if: [] }), INDICATORS, snapshot()).met).toBe(false);
    // A disabled or deleted indicator reads as no data, not as true.
    const withoutEma = INDICATORS.filter((item) => item.id !== "ema200");
    expect(alertRules.evaluate(rule(), withoutEma, snapshot()).met).toBe(false);
  });

  it("reads VWAP bands and the latest volatility point", () => {
    const aboveBand = rule({ if: [{ band: 1, ind: "vwm", k: "price", op: "above" }] });
    expect(alertRules.levelPrice({ band: 1, ind: "vwm" }, INDICATORS, READINGS)).toBe(74);
    expect(alertRules.evaluate(aboveBand, INDICATORS, snapshot({ price: 73 })).met).toBe(false);
    expect(alertRules.evaluate(aboveBand, INDICATORS, snapshot({ price: 74.5 })).met).toBe(true);

    const deepBottom = rule({ if: [{ k: "vpoint", min: 3, side: "B" }] });
    expect(alertRules.evaluate(deepBottom, INDICATORS, snapshot()).met).toBe(true);
    expect(alertRules.evaluate(deepBottom, INDICATORS, snapshot({ vPoint: { l: "T", lvl: 4 } })).met).toBe(false);
    expect(alertRules.evaluate(deepBottom, INDICATORS, snapshot({ vPoint: undefined })).met).toBe(false);
  });

  it("resolves the suggested plan to prices and drops targets on the wrong side", () => {
    const planned = rule({ plan: { dir: "LONG", expH: 24, sl: { ind: "ema200" }, tp: { pct: 4 } } });
    expect(alertRules.resolvePlan(planned, INDICATORS, snapshot({ price: 75 }))).toEqual({ dir: "LONG", expH: 24, sl: 70, tp: 78 });
    // A LONG stop above the price is no stop: it is left out, not suggested.
    expect(alertRules.resolvePlan(planned, INDICATORS, snapshot({ price: 69 }))).toEqual({ dir: "LONG", expH: 24, tp: 71.76 });
    const short = rule({ plan: { dir: "SHORT", sl: { pct: 2 }, tp: { band: -1, ind: "vwm" } } });
    expect(alertRules.resolvePlan(short, INDICATORS, snapshot({ price: 75 }))).toEqual({ dir: "SHORT", sl: 76.5, tp: 70 });
  });

  it("notifies once per crossing and respects the cooldown", () => {
    const now = Date.UTC(2026, 10, 29, 12, 0);
    const base = { now, rule: rule() };
    expect(alertRules.shouldNotify({ ...base, met: true, previous: undefined })).toBe(true);
    expect(alertRules.shouldNotify({ ...base, met: false, previous: undefined })).toBe(false);
    // Still true since the last check: no repeat.
    expect(alertRules.shouldNotify({ ...base, met: true, previous: { met: true, t: now - 60_000 } })).toBe(false);
    // Turned true again 30 minutes after the last message: inside the 60-minute cooldown.
    expect(alertRules.shouldNotify({ ...base, met: true, previous: { met: false, t: now - 30 * 60_000 } })).toBe(false);
    expect(alertRules.shouldNotify({ ...base, met: true, previous: { met: false, t: now - 61 * 60_000 } })).toBe(true);
  });

  it("drops malformed rules and conditions on save, and starts with no indicators", () => {
    const saved = alertRules.normalize({
      origin: "http://localhost:3010",
      rules: [
        { cooldownM: 15, id: "ok", if: [{ ind: "st15", is: "down", k: "trend" }, { k: "nonsense" }], name: " Short setup ", symbol: "sol_usdt" },
        { name: "no coin" },
        "not a rule",
      ],
    });
    expect(saved.indicators).toEqual([]);
    expect(saved.origin).toBe("http://localhost:3010");
    expect(saved.rules).toEqual([
      { cooldownM: 15, id: "ok", if: [{ ind: "st15", is: "down", k: "trend" }], name: "Short setup", on: true, symbol: "SOL", when: "all" },
    ]);
    expect(alertRules.normalize({ origin: "javascript:alert(1)" }).origin).toBeUndefined();
    expect(alertRules.indicatorIds(rule({ plan: { dir: "LONG", sl: { ind: "vwm" } } }))).toEqual(["st15", "ema200", "vwm"]);
  });

  it("writes a message with the conditions, the plan and a /live link that draws it", () => {
    const evaluation = alertRules.evaluate(rule(), INDICATORS, snapshot());
    const plan = { dir: "LONG" as const, expH: 24, sl: 70, tp: 76.1 };
    const { title, message } = alertMessage.build({ evaluation, origin: "https://precision.example", plan, price: 73, rule: rule() });

    expect(title).toBe("[ALERT] SOL LONG · SOL trend aligned");
    expect(message).toContain("Price: 73");
    expect(message).toContain("Plan: LONG · TP 76.1 · SL 70 · timeout 24h");
    expect(message).toContain("Chart: https://precision.example/live?symbol=SOL&dir=LONG&entry=73&tp=76.1&sl=70&expH=24");
    expect(message).toContain("Nothing was opened.");
    expect(message.match(/✓/g)).toHaveLength(2);
  });

  it("detects fresh volatility points like the engine, resuming from its saved state", () => {
    // A zigzag wide enough to print several 5%-move / 1%-retrace pivots.
    const closes = [100, 103, 107, 105, 110, 116, 114, 108, 101, 103, 96, 90, 92, 99, 106, 104];
    const klines = closes.map((close, index) => {
      const open = index * 300_000;
      const text = String(close);
      return [open, text, text, text, text, "1", open + 299_999, "0"] as unknown as Kline;
    });
    const source = { mode: "fresh" as const, move: 5, retrace: 1 };
    const engine = vpoints.detectVPoints({ klines, moveThreshold: 5, retracePercent: 1, symbol: "SOL" });
    expect(engine.length).toBeGreaterThan(1);

    const whole = alertVPoints.advance({ klines, source, state: undefined, symbol: "SOL" });
    expect(whole?.last).toMatchObject({ id: engine.at(-1)!.id, l: engine.at(-1)!.l, lvl: engine.at(-1)!.lvl });

    // Fed in two checks — and re-fed candles it has already seen — the result is the same.
    const first = alertVPoints.advance({ klines: klines.slice(0, 9), source, state: undefined, symbol: "SOL" });
    const resumed = alertVPoints.advance({ klines: klines.slice(6), source, state: first, symbol: "SOL" });
    expect(resumed).toEqual(whole);
    expect(alertVPoints.fromMs(resumed, source, 10 ** 12)).toBe(klines.at(-1)![0] + 300_000);

    // Other thresholds restart the detector instead of continuing the old one.
    const wider = { mode: "fresh" as const, move: 12, retrace: 1 };
    expect(alertVPoints.advance({ klines: klines.slice(-2), source: wider, state: whole, symbol: "SOL" })?.key).toBe("12:1");
    expect(alertRules.normalize({ vp: { mode: "fresh", move: 5, retrace: 1 } }).vp).toEqual(source);
    expect(alertRules.normalize({ vp: { mode: "fresh", move: 0, retrace: 1 } }).vp).toBeUndefined();
    expect(alertRules.normalize({ vp: { mode: "stored", move: 5, retrace: 1 } }).vp).toBeUndefined();
  });

  it("counts the largest rise and drop since the latest volatility point and checks them", () => {
    const FIVE = 300_000;
    const kline = (open: number, close: number) =>
      [open, "0", "0", "0", String(close), "1", open + FIVE - 1, "0"] as unknown as Kline;
    // A top at 100, formed inside the candle that opens at 10 × 5m.
    const point = { id: "top1", p: 100, t: 10 * FIVE + 60_000 };
    expect(alertVPoints.move.fromMs(undefined, point)).toBe(11 * FIVE);

    // The point's own candle is not counted; later closes and the current price are.
    const first = alertVPoints.move.advance({
      klines: [kline(10 * FIVE, 120), kline(11 * FIVE, 101), kline(12 * FIVE, 97)],
      point,
      price: 96,
      state: undefined,
    });
    expect(first).toEqual({ down: 4, id: "top1", t: 12 * FIVE, up: 1 });
    expect(alertVPoints.move.fromMs(first, point)).toBe(13 * FIVE);

    // Running maxima: a recovery does not shrink them, and re-fed candles are ignored.
    const second = alertVPoints.move.advance({
      klines: [kline(12 * FIVE, 80), kline(13 * FIVE, 99)],
      point,
      price: 99.5,
      state: first,
    });
    expect(second).toEqual({ down: 4, id: "top1", t: 13 * FIVE, up: 1 });
    // A new point restarts them.
    const next = alertVPoints.move.advance({ klines: [], point: { id: "bot1", p: 90, t: 20 * FIVE }, price: 90.9, state: second });
    expect(next.id).toBe("bot1");
    expect(next.down).toBe(0);
    expect(next.up).toBeCloseTo(1);

    const dropped = rule({ if: [{ dir: "down", k: "vmove", op: "gte", pct: 3 }] });
    const top = { down: 4, l: "T" as const, lvl: 3, up: 1 };
    const evaluation = alertRules.evaluate(dropped, INDICATORS, snapshot({ vPoint: top }));
    expect(evaluation.met).toBe(true);
    expect(evaluation.parts[0].text).toBe("largest drop since the latest volatility point at least 3% (now 4.00%)");
    expect(alertRules.evaluate(dropped, INDICATORS, snapshot({ vPoint: { ...top, down: 2.9 } })).met).toBe(false);
    const quiet = rule({ if: [{ dir: "up", k: "vmove", op: "lte", pct: 0.5 }] });
    expect(alertRules.evaluate(quiet, INDICATORS, snapshot({ vPoint: top })).met).toBe(false);
    expect(alertRules.evaluate(quiet, INDICATORS, snapshot({ vPoint: { ...top, up: 0.4 } })).met).toBe(true);
    // No point, or a point without counted moves: no reading, so it never fires.
    expect(alertRules.evaluate(dropped, INDICATORS, snapshot({ vPoint: undefined })).met).toBe(false);
    expect(alertRules.evaluate(dropped, INDICATORS, snapshot()).met).toBe(false);

    // Both volatility-point checks need the point; only this one needs the moves.
    expect(alertRules.usesVPoints(dropped)).toBe(true);
    expect(alertRules.usesMoves(dropped)).toBe(true);
    expect(alertRules.usesMoves(rule({ if: [{ k: "vpoint", min: 3 }] }))).toBe(false);
    const saved = alertRules.normalize({
      rules: [{ if: [{ dir: "down", k: "vmove", op: "lte", pct: 1.5 }, { k: "vmove", pct: -1 }, { k: "vmove", pct: 2 }], symbol: "sol" }],
    });
    expect(saved.rules[0].if).toEqual([
      { dir: "down", k: "vmove", op: "lte", pct: 1.5 },
      { dir: "up", k: "vmove", op: "gte", pct: 2 },
    ]);
  });

  // PROD:MANUAL_ALERT_NEW_VPOINT
  it("holds once for each new volatility point, never for one that was already there", () => {
    const top = { id: "T_1", t: 1_000 };
    const bottom = { id: "B_2", t: 2_000 };
    // The first point seen only sets the baseline.
    const first = alertVPoints.seen.advance({ key: "stored", point: top, state: undefined });
    expect(first).toEqual({ isNew: false, state: { id: "T_1", key: "stored", t: 1_000 } });
    // The same point again is not new; the next point is, once.
    expect(alertVPoints.seen.advance({ key: "stored", point: top, state: first.state }).isNew).toBe(false);
    const second = alertVPoints.seen.advance({ key: "stored", point: bottom, state: first.state });
    expect(second).toEqual({ isNew: true, state: { id: "B_2", key: "stored", t: 2_000 } });
    expect(alertVPoints.seen.advance({ key: "stored", point: bottom, state: second.state }).isNew).toBe(false);
    // A rewound list (an earlier pivot) and another source start over without firing.
    expect(alertVPoints.seen.advance({ key: "stored", point: top, state: second.state })).toEqual({
      isNew: false,
      state: { id: "T_1", key: "stored", t: 1_000 },
    });
    expect(alertVPoints.seen.sourceKey(undefined)).toBe("stored");
    expect(alertVPoints.seen.sourceKey({ mode: "fresh", move: 5, retrace: 1 })).toBe("5:1");
    expect(alertVPoints.seen.advance({ key: "5:1", point: { id: "T_3", t: 3_000 }, state: second.state }).isNew).toBe(false);
    // A failed read (no point) keeps the memory, so the point after it still counts.
    expect(alertVPoints.seen.advance({ key: "stored", point: undefined, state: first.state })).toEqual({
      isNew: false,
      state: first.state,
    });

    const any = rule({ if: [{ k: "vnew" }] });
    const point = { l: "B" as const, lvl: -3, p: 71.23456789, t: Date.UTC(2026, 10, 30, 4, 15) };
    const fired = alertRules.evaluate(any, INDICATORS, snapshot({ vPoint: { ...point, isNew: true } }));
    expect(fired.met).toBe(true);
    expect(fired.parts[0].text).toBe(
      "new volatility point formed (latest point: bottom, level 3, price 71.2346, 11/30 04:15 UTC)",
    );
    expect(alertRules.evaluate(any, INDICATORS, snapshot({ vPoint: { ...point, isNew: false } })).met).toBe(false);
    // Not compared yet, or no point at all: no reading, so it never fires.
    expect(alertRules.evaluate(any, INDICATORS, snapshot({ vPoint: point })).parts[0].met).toBeUndefined();
    expect(alertRules.evaluate(any, INDICATORS, snapshot({ vPoint: undefined })).met).toBe(false);

    // Side and level narrow which new points count.
    const bigTop = rule({ if: [{ k: "vnew", min: 3, side: "T" }] });
    expect(alertRules.describe.condition(bigTop.if[0], INDICATORS)).toBe("new top volatility point formed at level 3 or beyond");
    expect(alertRules.evaluate(bigTop, INDICATORS, snapshot({ vPoint: { ...point, isNew: true } })).met).toBe(false);
    expect(alertRules.evaluate(bigTop, INDICATORS, snapshot({ vPoint: { isNew: true, l: "T", lvl: 2 } })).met).toBe(false);
    expect(alertRules.evaluate(bigTop, INDICATORS, snapshot({ vPoint: { isNew: true, l: "T", lvl: 3 } })).met).toBe(true);

    expect(alertRules.usesNewPoints(any)).toBe(true);
    expect(alertRules.usesVPoints(any)).toBe(true);
    expect(alertRules.usesNewPoints(rule({ if: [{ k: "vpoint", min: 3 }] }))).toBe(false);
    const saved = alertRules.normalize({
      rules: [{ if: [{ k: "vnew" }, { k: "vnew", min: 2.7, side: "B" }, { k: "vnew", min: -1, side: "x" }], symbol: "sol" }],
    });
    expect(saved.rules[0].if).toEqual([{ k: "vnew" }, { k: "vnew", min: 2, side: "B" }, { k: "vnew" }]);
  });

  it("checks the latest closed candle's body and volume against the 20 before it", () => {
    // PROD:MANUAL_ALERT_CANDLE
    const MIN = 60_000;
    const candle = (i: number, open: number, close: number, vol: number) =>
      [i * 5 * MIN, String(open), String(Math.max(open, close)), String(Math.min(open, close)), String(close), String(vol), (i + 1) * 5 * MIN - 1] as unknown as Kline;
    // 20 quiet candles, then a −2% candle on 4× volume; a still-open candle after it is ignored.
    const klines = [...Array.from({ length: 20 }, (_, i) => candle(i, 100, 100.1, 10)), candle(20, 100, 98, 40), candle(21, 98, 90, 999)];
    const latest = alertCandles.latest(klines, 21 * 5 * MIN);
    expect(latest?.body).toBeCloseTo(-2, 9);
    expect(latest?.avgVol).toBeCloseTo(10, 9);

    const candles = { "5m": latest! };
    const check = (conditions: ManualAlertRule["if"]) => alertRules.evaluate(rule({ if: conditions }), INDICATORS, snapshot({ candles })).met;
    expect(check([{ dir: "any", k: "candle", pct: 1.5, tf: "5m" }])).toBe(true);
    expect(check([{ dir: "down", k: "candle", pct: 1.5, tf: "5m" }])).toBe(true);
    expect(check([{ dir: "up", k: "candle", pct: 1.5, tf: "5m" }])).toBe(false);
    expect(check([{ dir: "any", k: "candle", pct: 2.5, tf: "5m" }])).toBe(false);
    expect(check([{ k: "volume", tf: "5m", x: 3 }])).toBe(true);
    expect(check([{ k: "volume", tf: "5m", x: 5 }])).toBe(false);
    // No reading for a timeframe counts as not met.
    expect(check([{ dir: "any", k: "candle", pct: 1, tf: "1h" }])).toBe(false);
    expect(alertRules.evaluate(rule({ if: [{ k: "volume", tf: "5m", x: 3 }] }), INDICATORS, snapshot({ candles })).parts[0].now).toBe("4.0× average");
    // Too few candles before it: no average, so no volume reading.
    expect(alertCandles.latest(klines.slice(10, 21), 21 * 5 * MIN)?.avgVol).toBeUndefined();
    // Saved rules keep valid checks and drop broken ones.
    const saved = alertRules.normalize({
      rules: [{ if: [{ k: "candle", pct: 2, tf: "1h" }, { k: "volume", x: 0 }, { k: "candle", pct: 1, tf: "7m" }], symbol: "LINK" }],
    }).rules[0].if;
    expect(saved).toEqual([
      { dir: "any", k: "candle", pct: 2, tf: "1h" },
      { dir: "any", k: "candle", pct: 1, tf: "5m" },
    ]);
  });
});
