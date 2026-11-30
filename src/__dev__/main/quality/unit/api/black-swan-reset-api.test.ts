import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

import blackSwan, { type BlackSwanState } from "@/lib/system/trading/black-swan";

const mocks = vi.hoisted(() => ({
  status: {} as Record<string, any>,
}));

vi.mock("@/lib/system/storage", () => ({
  runtimeStorage: {
    catalog: { load: vi.fn(async () => ({ mode: "sandbox" })) },
    status: {
      load: vi.fn(async () => mocks.status),
      update: vi.fn(async (_mode: string, fn: (status: any) => void) => {
        fn(mocks.status);
        return mocks.status;
      }),
    },
  },
}));

import handler from "@/pages/api/system/black-swan";

const MINUTE_MS = 60_000;
const T0 = Date.UTC(2026, 10, 30, 1, 15);

/** One closed 1m candle at `openTime` closing at `close`. */
function candle(openTime: number, close: number) {
  return [openTime, String(close), String(close), String(close), String(close), "1", openTime + MINUTE_MS - 1] as never;
}

/** 65 closed 1m candles up to `now`, all at 100 except the last `drop` at `last`. */
function btcWindow(now: number, last = 100, drop = 0) {
  const latestOpen = Math.floor(now / MINUTE_MS) * MINUTE_MS - MINUTE_MS;
  return Array.from({ length: 65 }, (_, index) => {
    const open = latestOpen - (64 - index) * MINUTE_MS;
    return candle(open, index >= 65 - drop ? last : 100);
  });
}

async function post(action: string) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  await handler({ body: { action }, method: "POST" } as NextApiRequest, { status } as unknown as NextApiResponse);
  return { body: json.mock.calls[0]?.[0], code: (status.mock.calls[0] as unknown[] | undefined)?.[0] };
}

const RECOVERY: BlackSwanState = {
  evidence: { btc: {} },
  reason: "COOLDOWN",
  recoverySince: T0,
  since: T0,
  status: "RECOVERY",
  t: T0 + 5 * MINUTE_MS,
};

describe("Black Swan manual reset", () => {
  beforeEach(() => {
    mocks.status = {
      blackSwan: RECOVERY,
      blackSwanTimeline: {
        enabled: true,
        endTime: T0 + 5 * MINUTE_MS,
        segments: [{ enabled: true, reason: "COOLDOWN", status: "RECOVERY", t: T0 }],
        startTime: T0,
      },
    };
  });

  it("sets the state to NORMAL now and records it on the timeline", async () => {
    // PROD:BLACK_SWAN_MANUAL_RESET
    const { body, code } = await post("reset-normal");

    expect(code).toBe(200);
    expect(body.state).toMatchObject({ reason: "MANUAL_RESET", status: "NORMAL" });
    expect(body.state.recoverySince).toBeUndefined();
    expect(blackSwan.state.isProtective(mocks.status.blackSwan)).toBe(false);
    expect(mocks.status.blackSwanTimeline.segments.at(-1)).toMatchObject({ reason: "MANUAL_RESET", status: "NORMAL" });
  });

  it("refuses when protection is already NORMAL", async () => {
    mocks.status.blackSwan = blackSwan.state.resetToNormal(RECOVERY, T0);
    const { code } = await post("reset-normal");
    expect(code).toBe(409);
  });

  it("stays NORMAL on a healthy next check and protects again past a warning", () => {
    // PROD:BLACK_SWAN_MANUAL_RESET
    const reset = blackSwan.state.resetToNormal(RECOVERY, T0);
    const config = { ...blackSwan.config.defaults, enabled: true };
    const now = T0 + MINUTE_MS;

    const healthy = blackSwan.detector.evaluate({ btcCandles: btcWindow(now), config, currentTimeMs: now, mode: "live", previous: reset });
    expect(healthy).toMatchObject({ reason: "HEALTHY", status: "NORMAL" });

    const warning = blackSwan.detector.evaluate({ btcCandles: btcWindow(now, 95, 2), config, currentTimeMs: now, mode: "live", previous: reset });
    expect(warning).toMatchObject({ reason: "BTC_WARNING", status: "WATCH" });
  });
});
