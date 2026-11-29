import { systemLog } from "@/lib/system/logging";
import { systemNotif } from "@/lib/system/notification";
import { runtimePendingEntries, runtimeStorage } from "@/lib/system/storage";
import pendingEntry, { type PendingEntry } from "@/lib/system/trading/pending-entry";

import productionManual from "./manual";
import manualMarket from "./manual-market";

// PROD:PENDING_ENTRY — armed manual positions are checked once a minute.
// One that is inside its time window with the price inside its trigger area
// opens through the engine like any manual position, once. One armed in the
// other mode is cancelled: a sandbox entry never becomes a live order.

/** Prices are read on 1m candles: the freshest the stream offers. */
const INTERVAL = "1m" as const;

const scope = globalThis as unknown as { precisionPendingEntries?: { running: boolean } };
const memory = (scope.precisionPendingEntries ??= { running: false });

function describe(entry: PendingEntry): string {
  return `${entry.symbol} ${entry.dir} at ${entry.entry}`;
}

/** Tells the operator how a pending entry ended. */
async function notify(entry: PendingEntry): Promise<void> {
  const outcome = entry.status === "filled" ? `filled at ${entry.fill ?? "market"}` : entry.status;
  await systemNotif
    .central({
      dashboard: "PRECISION",
      dedupeKey: `pending-entry:${entry.id}:${entry.status}`,
      key: "NOTIF_MANUAL_ALERT",
      message: [
        `Pending entry: ${describe(entry)}`,
        `Account: ${entry.account} · ${entry.mode}`,
        `Result: ${outcome}`,
        entry.msg,
      ]
        .filter(Boolean)
        .join("\n"),
      title: `[PENDING ENTRY] ${entry.symbol} ${entry.dir} ${outcome}`,
    })
    .catch((error) => systemLog.error("[pending-entries] notification failed", error));
}

/** Resolves one waiting entry for this minute; returns it changed, or undefined to keep waiting. */
async function resolve(params: {
  entry: PendingEntry;
  mode: "live" | "sandbox";
  now: number;
  price: number | undefined;
}): Promise<PendingEntry | undefined> {
  const { entry, now } = params;
  const verdict = pendingEntry.evaluate(params);
  if (verdict.action === "wait") return undefined;
  if (verdict.action === "end") {
    return { ...entry, doneAt: now, msg: verdict.msg, status: verdict.status };
  }

  // The engine's own mode is checked again inside its serialized pass: the
  // saved setting can change while a running engine still holds the old mode.
  const outcome = await productionManual.position.open(pendingEntry.toRequest(entry), {
    mode: entry.mode,
  });
  if (outcome.executed) {
    return {
      ...entry,
      doneAt: now,
      fill: outcome.position?.opened.price,
      msg: `Opened when the price reached ${params.price}.`,
      status: "filled",
    };
  }
  return {
    ...entry,
    doneAt: now,
    msg: outcome.blockReason ?? "The engine did not open the position.",
    status: outcome.modeMismatch ? "cancelled" : "refused",
  };
}

/** Checks every waiting entry once; a check already in flight is not doubled. */
async function once(): Promise<void> {
  if (memory.running) return;
  memory.running = true;
  try {
    const waiting = (await runtimePendingEntries.load()).filter((entry) => entry.status === "waiting");
    if (waiting.length === 0) return;

    const now = Date.now();
    const mode = (await runtimeStorage.catalog.load()).mode;
    const source = await manualMarket.open(now);
    source.market.live?.track([...new Set(waiting.map((entry) => entry.symbol))], INTERVAL);

    const prices = new Map<string, number | undefined>();
    const changed: PendingEntry[] = [];
    for (const entry of waiting) {
      if (!prices.has(entry.symbol)) {
        prices.set(
          entry.symbol,
          await manualMarket.price(source, entry.symbol, INTERVAL).catch(() => undefined),
        );
      }
      const next = await resolve({ entry, mode, now, price: prices.get(entry.symbol) }).catch(
        (error): PendingEntry => ({
          ...entry,
          doneAt: now,
          msg: error instanceof Error ? error.message : String(error),
          status: "refused",
        }),
      );
      if (next) changed.push(next);
    }
    if (changed.length === 0) return;

    const byId = new Map(changed.map((entry) => [entry.id, entry]));
    await runtimePendingEntries.update((entries) =>
      entries.map((entry) => {
        const next = byId.get(entry.id);
        // A fill always stands; any other ending yields to a cancel made meanwhile.
        return next && (entry.status === "waiting" || next.status === "filled") ? next : entry;
      }),
    );
    await Promise.all(changed.map(notify));
  } catch (error) {
    systemLog.error("[pending-entries] check failed", error);
  } finally {
    memory.running = false;
  }
}

const productionPendingEntries = { run: { once } } as const;

export default productionPendingEntries;
