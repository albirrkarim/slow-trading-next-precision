import { entry } from "@/lib/system/trading";
import type { EntryRecommendation } from "@/lib/system/trading";
import type { VolatilityPoint } from "@/lib/system/types";


const entrySequenceCandidates = {
  threshold: {
    /**
     * Resolves the dashboard threshold with the same rules as the entry gate.
     */
    resolve(value?: number) {
      return entry.threshold.resolve(value);
    },
    resolveMax(value?: number) {
      return entry.threshold.resolveMax(value);
    },
  },

  /**
   * Builds client-side entry candidates from loaded vPoints for dashboard-only
   * metric estimates. This avoids replaying the full decision engine on the API
   * path when the metric panels are collapsed. BTC is always loaded as
   * market context, so it counts only when `symbols` (the configured
   * coins) lists it — BOTH:TRADE_BTC_WHEN_CONFIGURED.
   */
  build({
    minEntryAbsLevel,
    maxEntryAbsLevel,
    symbols,
    volatilityMap,
  }: {
    minEntryAbsLevel?: number;
    maxEntryAbsLevel?: number;
    /** Configured coins; omitted means BTC is context only. */
    symbols?: string[];
    volatilityMap: Record<string, VolatilityPoint[]>;
  }): EntryRecommendation[] {
    const tradesBtc = (symbols ?? []).some(
      (configured) => configured.trim().toUpperCase().replace(/_USDT$/, "") === "BTC",
    );
    const threshold = entrySequenceCandidates.threshold.resolve(
      minEntryAbsLevel,
    );
    const maximum = entrySequenceCandidates.threshold.resolveMax(
      maxEntryAbsLevel,
    );

    return Object.entries(volatilityMap).flatMap(([rawSymbol, points]) => {
      const symbol = rawSymbol.trim().toUpperCase();
      if (symbol === "BTC" && !tradesBtc) return [];

      return points
        .filter((point) => entry.threshold.contains(point.lvl, threshold, maximum))
        .map((point) => ({
          ...point,
          amountProbab: 1,
          maxLeverage: 1,
          message: "client vPoint entry candidate",
          symbol,
        }));
    });
  },
};

export default entrySequenceCandidates;
