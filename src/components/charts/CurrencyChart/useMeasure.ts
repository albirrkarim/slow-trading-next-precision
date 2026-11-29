"use client";

import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { useEffect, useMemo, useRef } from "react";

import chartMeasure, { type MeasurePart, type MeasurePoint } from "@/lib/system/utils/ui/chart-measure";
import type { ChartMeasure } from "@/lib/system/utils/ui/live-drawings";

import { MeasurePrimitive } from "./MeasurePrimitive";
import type { CandlePoint } from "./types";

/** Short random id for a new measurement. */
function newId(): string {
  return `m${Math.random().toString(36).slice(2, 10)}`;
}

interface Live {
  phase: "drawing" | "done";
  a: MeasurePoint;
  b: MeasurePoint;
  /** Saved when finished: started from the Measure button, not with Shift. */
  keep: boolean;
}

interface Drag {
  id: string;
  part: MeasurePart;
  origin: ChartMeasure;
  from: MeasurePoint;
  draft: ChartMeasure;
}

/**
 * The measure tool on a chart.
 *
 * - While `measuring`, a click sets the first point, the pointer moves the
 *   second, and a second click fixes it: the measurement is saved through
 *   `onMeasuresChange` and selected. Shift+click does the same at any time
 *   but keeps the result only until the next click or Esc.
 * - A saved measurement is selected by clicking it; then its ends or the
 *   whole box can be dragged, and its delete button or Delete removes it.
 *
 * Its pointer listener must be registered before the trade plans' so a
 * measuring click never grabs a drawing: call this hook before
 * `useTradePlans`. Disabled without `onMeasuringChange`.
 */
export function useMeasure({
  chartRef,
  seriesRef,
  containerRef,
  data,
  measuring,
  onMeasuringChange,
  measures,
  onMeasuresChange,
  onSelect,
}: {
  chartRef: { current: IChartApi | null };
  seriesRef: { current: ISeriesApi<any> | null };
  containerRef: { current: HTMLDivElement | null };
  data: CandlePoint[];
  measuring: boolean;
  onMeasuringChange: ((measuring: boolean) => void) | undefined;
  /** Saved measurements; without `onMeasuresChange` every measurement is temporary. */
  measures: ChartMeasure[] | undefined;
  onMeasuresChange: ((measures: ChartMeasure[]) => void) | undefined;
  /** A saved measurement was selected (or the selection cleared, with null). */
  onSelect?: (id: string | null) => void;
}) {
  const enabled = Boolean(onMeasuringChange);
  const primitiveRef = useRef<MeasurePrimitive | null>(null);
  const live = useRef<Live | null>(null);
  const drag = useRef<Drag | null>(null);
  const selected = useRef<string | null>(null);
  const latest = useRef({ measures: measures ?? [], measuring, onMeasuresChange, onMeasuringChange, onSelect });
  useEffect(() => {
    latest.current = { measures: measures ?? [], measuring, onMeasuresChange, onMeasuringChange, onSelect };
  }, [measures, measuring, onMeasuresChange, onMeasuringChange, onSelect]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!enabled || !series) return;
    const primitive = new MeasurePrimitive();
    series.attachPrimitive(primitive);
    primitiveRef.current = primitive;
    // eslint-disable-next-line consistent-return
    return () => {
      primitiveRef.current = null;
      // The chart is removed first on unmount; detaching then would redraw a disposed chart.
      if (seriesRef.current !== series) return;
      series.detachPrimitive(primitive);
    };
  }, [enabled, seriesRef]);

  // Times only change when a candle opens or history loads, not per tick.
  const timesKey = `${data.length}:${data[0]?.time}:${data.at(-1)?.time}`;
  const times = useMemo(
    () => Array.from(new Set(data.map((candle) => candle.time))).sort((a, b) => a - b),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timesKey],
  );
  useEffect(() => {
    primitiveRef.current?.update({ times });
  }, [enabled, times]);

  useEffect(() => {
    const list = measures ?? [];
    // A measurement deleted elsewhere (another chart of the coin) is no longer selected.
    if (selected.current && !list.some((item) => item.id === selected.current)) selected.current = null;
    primitiveRef.current?.update({ measures: list, selectedId: selected.current });
  }, [enabled, measures]);

  // Switching the tool off mid-measure drops the half-drawn measurement.
  useEffect(() => {
    if (measuring || live.current?.phase !== "drawing") return;
    live.current = null;
    primitiveRef.current?.update({ live: null });
  }, [measuring]);

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;

    const showLive = () => primitiveRef.current?.update({ live: live.current && { a: live.current.a, b: live.current.b } });
    const choose = (id: string | null) => {
      if (selected.current === id) return;
      selected.current = id;
      primitiveRef.current?.update({ selectedId: id });
      latest.current.onSelect?.(id);
    };
    const save = (next: ChartMeasure[]) => {
      primitiveRef.current?.update({ measures: next });
      latest.current.onMeasuresChange?.(next);
    };
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = container.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const pointAt = (x: number, y: number): MeasurePoint | null => {
      const timeScale = chartRef.current?.timeScale();
      // Only the plot area: not the price scale or the time axis.
      if (!timeScale || x > timeScale.width() || y > container.clientHeight - timeScale.height()) return null;
      const t = primitiveRef.current?.xToTime(x) ?? null;
      const price = primitiveRef.current?.yToPrice(y) ?? null;
      return t === null || price === null || !(price > 0) ? null : { price, t };
    };
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const move = (event: PointerEvent) => {
      const { x, y } = local(event);
      const point = pointAt(x, y);
      if (!point) return;
      if (drag.current) {
        const { origin, part, from } = drag.current;
        const ends = chartMeasure.drag(origin, part, from, point, primitiveRef.current?.stepMs() ?? 0);
        drag.current.draft = { ...origin, ...ends };
        primitiveRef.current?.update({ draft: drag.current.draft });
        return;
      }
      if (live.current?.phase === "drawing") {
        live.current = { ...live.current, b: point };
        showLive();
      }
    };
    const release = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      const done = drag.current;
      drag.current = null;
      if (!done) return;
      primitiveRef.current?.update({ draft: null });
      const changed = done.draft.a.t !== done.origin.a.t || done.draft.a.price !== done.origin.a.price ||
        done.draft.b.t !== done.origin.b.t || done.draft.b.price !== done.origin.b.price;
      if (changed) save(latest.current.measures.map((item) => (item.id === done.id ? done.draft : item)));
    };

    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const { x, y } = local(event);
      const point = pointAt(x, y);
      if (!point) return;
      const current = live.current;

      // Second click: fix the measurement.
      if (current?.phase === "drawing") {
        swallow(event);
        if (current.keep && latest.current.onMeasuresChange) {
          const saved: ChartMeasure = { a: current.a, b: point, id: newId() };
          live.current = null;
          showLive();
          save([...latest.current.measures, saved]);
          choose(saved.id);
        } else {
          live.current = { ...current, b: point, phase: "done" };
          showLive();
        }
        latest.current.onMeasuringChange?.(false);
        return;
      }
      // First click: start one.
      if (latest.current.measuring || event.shiftKey) {
        swallow(event);
        live.current = { a: point, b: point, keep: latest.current.measuring, phase: "drawing" };
        showLive();
        choose(null);
        latest.current.onMeasuringChange?.(true);
        return;
      }
      // A temporary measurement goes on the next click.
      if (current) {
        live.current = null;
        showLive();
      }
      // A saved one: delete it, or select it and grab the part under the pointer.
      const hit = primitiveRef.current?.pick(x, y);
      if (!hit) {
        choose(null);
        return;
      }
      swallow(event);
      if (hit.part === "delete") {
        choose(null);
        save(latest.current.measures.filter((item) => item.id !== hit.id));
        return;
      }
      const origin = latest.current.measures.find((item) => item.id === hit.id);
      if (!origin) return;
      choose(hit.id);
      drag.current = { draft: origin, from: point, id: hit.id, origin, part: hit.part };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", release);
      window.addEventListener("pointercancel", release);
    };
    // While drawing a measurement the pointer moves without a button held.
    const hover = (event: PointerEvent) => {
      if (live.current?.phase === "drawing" && !drag.current) move(event);
    };
    // The chart pans on mouse/touch events, which still fire after the pointer
    // event: hold them back while measuring or dragging so the chart stays put.
    const shield = (event: Event) => {
      if (live.current?.phase === "drawing" || drag.current || latest.current.measuring || (event as MouseEvent).shiftKey) {
        event.stopPropagation();
      }
    };
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true'], [role='combobox']")) return;
      if (event.key === "Escape") {
        if (live.current) {
          live.current = null;
          showLive();
          latest.current.onMeasuringChange?.(false);
        } else choose(null);
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selected.current) {
        const id = selected.current;
        choose(null);
        save(latest.current.measures.filter((item) => item.id !== id));
      }
    };

    container.addEventListener("pointerdown", down, true);
    container.addEventListener("pointermove", hover);
    container.addEventListener("mousedown", shield, true);
    container.addEventListener("touchstart", shield, true);
    window.addEventListener("keydown", key);
    // eslint-disable-next-line consistent-return
    return () => {
      release();
      container.removeEventListener("pointerdown", down, true);
      container.removeEventListener("pointermove", hover);
      container.removeEventListener("mousedown", shield, true);
      container.removeEventListener("touchstart", shield, true);
      window.removeEventListener("keydown", key);
    };
  }, [chartRef, containerRef, enabled]);
}
