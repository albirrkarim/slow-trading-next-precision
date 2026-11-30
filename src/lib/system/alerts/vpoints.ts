/**
 * Volatility points for manual alerts when the operator detects them fresh
 * with their own thresholds instead of reading the engine's stored points.
 * The same detector as the engine, advanced one closed candle at a time and
 * resumable from a small saved state. Pure; no I/O.
 */
import type { Kline } from "../types/market";
import vpoints, { type PredictorMemory } from "../utils/vpoints";

import type {
  ManualAlertMoveState,
  ManualAlertSeenPoint,
  ManualAlertVPointSource,
  ManualAlertVPointState,
} from "./types";

/** Candles the fresh detector reads. */
const INTERVAL = "5m" as const;
const INTERVAL_MS = 5 * 60_000;
/** History a new detector starts from, so levels have a streak to count. */
const WARMUP_MS = 30 * 24 * 60 * 60_000;

/** Thresholds as one string: a saved state built with others must restart. */
function keyOf(source: ManualAlertVPointSource): string {
  return `${source.move}:${source.retrace}`;
}

/** Open time (ms) the detector needs candles from, given its saved state. */
function fromMs(
  state: ManualAlertVPointState | undefined,
  source: ManualAlertVPointSource,
  now: number,
): number {
  return state && state.key === keyOf(source)
    ? state.t + INTERVAL_MS
    : Math.floor((now - WARMUP_MS) / INTERVAL_MS) * INTERVAL_MS;
}

/**
 * Feeds newly closed candles to the detector and returns its next state.
 * A state built with other thresholds is discarded and rebuilt from the
 * given candles. Candles at or before the saved cursor are ignored.
 */
function advance(params: {
  state: ManualAlertVPointState | undefined;
  source: ManualAlertVPointSource;
  klines: Kline[];
  symbol: string;
}): ManualAlertVPointState | undefined {
  const { klines, source, symbol } = params;
  const key = keyOf(source);
  let state = params.state?.key === key ? params.state : undefined;

  for (const kline of klines) {
    if (!state) {
      // The first candle only seeds the detector, as in the engine.
      state = {
        key,
        mem: vpoints.createMemory({
          firstClose: parseFloat(kline[4]),
          firstTime: kline[0],
          moveThreshold: source.move,
          retracePercent: source.retrace,
        }).value,
        t: kline[0],
      };
      continue;
    }
    if (kline[0] <= state.t) continue;
    const processed = vpoints.processKline({
      kline,
      memory: { value: state.mem },
      previousPoint: state.last as never,
      symbol,
    });
    const point = processed.point;
    state = {
      key,
      last: point ? { id: point.id, l: point.l, lvl: point.lvl, p: point.p, t: point.t } : state.last,
      mem: processed.memory.value as PredictorMemory,
      t: kline[0],
    };
  }
  return state;
}

/** The point a move is measured from. */
interface MovePoint {
  id: string;
  /** Price. */
  p: number;
  /** Formed at, ms. */
  t: number;
}

/** Open time (ms) of the 5m candle that contains the point. */
function pointCandle(point: MovePoint): number {
  return Math.floor(point.t / INTERVAL_MS) * INTERVAL_MS;
}

/** Open time (ms) the move tracker needs candles from, given its saved state. */
function moveFromMs(state: ManualAlertMoveState | undefined, point: MovePoint): number {
  return (state?.id === point.id ? state.t : pointCandle(point)) + INTERVAL_MS;
}

/**
 * The largest rise and drop of the price away from `point` since it formed:
 * the closes of the 5m candles after the point's own candle, plus the
 * current price. Running maxima, like the engine's `maxUpPct`/`maxDownPct`:
 * they only grow until a new point restarts them. Candles at or before the
 * saved cursor are ignored.
 */
function advanceMove(params: {
  state: ManualAlertMoveState | undefined;
  point: MovePoint;
  klines: Kline[];
  /** Latest price; the forming candle counts too. */
  price: number;
}): ManualAlertMoveState {
  const { klines, point, price } = params;
  const state: ManualAlertMoveState =
    params.state?.id === point.id
      ? { ...params.state }
      : { down: 0, id: point.id, t: pointCandle(point), up: 0 };
  const count = (value: number) => {
    if (!Number.isFinite(value) || !(point.p > 0)) return;
    const drift = ((value - point.p) / point.p) * 100;
    if (drift > state.up) state.up = drift;
    if (-drift > state.down) state.down = -drift;
  };
  for (const kline of klines) {
    if (kline[0] <= state.t) continue;
    count(parseFloat(kline[4]));
    state.t = kline[0];
  }
  count(price);
  return state;
}

/** Where a coin's points are read from, as one string: the engine's stored points, or the fresh thresholds. */
function sourceKey(source: ManualAlertVPointSource | undefined): string {
  return source ? keyOf(source) : "stored";
}

/**
 * Whether `point` is new since the previous check, and what to remember for
 * the next one. New means another point than the one seen last, with a later
 * pivot time, read from the same source. The first point seen for a coin, or
 * the first after the source changed, only sets the baseline: a point that
 * was already there is never reported as new. Without a point the memory is
 * kept as it was.
 */
function seeNew(params: {
  state: ManualAlertSeenPoint | undefined;
  point: { id: string; t: number } | undefined;
  /** `sourceKey` of where the point was read from. */
  key: string;
}): { isNew: boolean; state: ManualAlertSeenPoint | undefined } {
  const { key, point } = params;
  const state = params.state?.key === key ? params.state : undefined;
  if (!point) return { isNew: false, state };
  if (state?.id === point.id) return { isNew: false, state };
  return {
    // An earlier pivot than the one seen last means the list was rewound, not a new point.
    isNew: state ? point.t > state.t : false,
    state: { id: point.id, key, t: point.t },
  };
}

const alertVPoints = {
  INTERVAL,
  advance,
  fromMs,
  keyOf,
  move: { advance: advanceMove, fromMs: moveFromMs },
  seen: { advance: seeNew, sourceKey },
} as const;

export default alertVPoints;
