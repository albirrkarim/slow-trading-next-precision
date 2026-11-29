import alerts from "./alerts";
import pendingEntries from "./pending-entries";

// PROD:MANUAL_ALERT_RUNNER / PROD:PENDING_ENTRY — one every-minute loop for
// manual trading, independent of the trading runner: pending entries first
// (a price trigger should not wait behind indicator math), then alert rules.

const MINUTE_MS = 60_000;
/** Delay past the minute so the just-closed candle has arrived on the stream. */
const AFTER_CLOSE_MS = 5_000;

const scope = globalThis as unknown as {
  precisionManualLoop?: { timer?: ReturnType<typeof setTimeout> };
};
const memory = (scope.precisionManualLoop ??= {});

async function tick(): Promise<void> {
  await pendingEntries.run.once();
  await alerts.run.once();
}

/** Schedules the next tick a few seconds after the next minute closes. */
function schedule(): void {
  const delay = MINUTE_MS - (Date.now() % MINUTE_MS) + AFTER_CLOSE_MS;
  memory.timer = setTimeout(() => {
    void tick().finally(schedule);
  }, delay);
  memory.timer.unref?.();
}

/** Starts the loop; a second call is a no-op. */
function start(): void {
  if (memory.timer) return;
  schedule();
}

function stop(): void {
  if (memory.timer) clearTimeout(memory.timer);
  memory.timer = undefined;
}

const manualLoop = { lifecycle: { start, stop } } as const;

export default manualLoop;
