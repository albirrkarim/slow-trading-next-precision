/**
 * Series primitive that draws measurements: for each, a box from its first
 * point to its second, arrows along the price and time sides, and a label
 * with the price change, percent, bars and time. Saved measurements can be
 * selected (handles at both ends and a delete button) and hit-tested for
 * dragging; one unsaved measurement (being drawn, or a Shift+click one) is
 * drawn on top. Follows the lightweight-charts v5 primitive contract.
 */
import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitiveHoveredItem,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";

import chartMeasure, { type MeasurePart, type MeasurePoint } from "@/lib/system/utils/ui/chart-measure";
import type { ChartMeasure } from "@/lib/system/utils/ui/live-drawings";

import { ChartTimeAxis } from "./ChartTimeAxis";

const UP_COLOR = "#26a69a";
const DOWN_COLOR = "#ef5350";
const UP_FILL = "rgba(38, 166, 154, 0.14)";
const DOWN_FILL = "rgba(239, 83, 80, 0.14)";
const LABEL_FONT = "12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const LINE_HEIGHT = 16;
const PADDING = 6;
const GAP = 6;
const ARROW_PX = 6;
const HANDLE_PX = 8;
const HIT_PX = 7;
const DELETE_PX = 18;
/** Material "delete" glyph on a 24 × 24 grid. */
const DELETE_ICON = "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z";

/** Id of the unsaved measurement. */
const LIVE_ID = "";

/** Where a measurement was last drawn, in pane pixels, for hit testing. */
interface Drawn {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: { x: number; y: number; w: number; h: number };
  remove?: { x: number; y: number };
}

/** What lies under the pointer: a measurement's end, body, or delete button. */
export interface MeasureHit {
  id: string;
  part: MeasurePart | "delete";
}

const CURSOR: Record<MeasureHit["part"], string> = { a: "move", b: "move", body: "grab", delete: "pointer" };

export class MeasurePrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly axis = new ChartTimeAxis(() => this.chart);
  private measures: ChartMeasure[] = [];
  private selectedId: string | null = null;
  /** A saved measurement while it is dragged, drawn in place of the stored one. */
  private draft: ChartMeasure | null = null;
  /** The unsaved measurement: being drawn, or a Shift+click one. */
  private live: { a: MeasurePoint; b: MeasurePoint } | null = null;
  private drawn: Drawn[] = [];
  private readonly views: IPrimitivePaneView[] = [{ renderer: () => this.renderer, zOrder: () => "top" }];
  private readonly renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target) };

  attached({ chart, series, requestUpdate }: SeriesAttachedParameter<Time>): void {
    this.chart = chart as IChartApi;
    this.series = series;
    this.requestUpdate = requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  update(state: {
    measures?: ChartMeasure[];
    selectedId?: string | null;
    draft?: ChartMeasure | null;
    live?: { a: MeasurePoint; b: MeasurePoint } | null;
    times?: number[];
  }): void {
    if (state.measures) this.measures = state.measures;
    if (state.selectedId !== undefined) this.selectedId = state.selectedId;
    if (state.draft !== undefined) this.draft = state.draft;
    if (state.live !== undefined) this.live = state.live;
    if (state.times) this.axis.setTimes(state.times);
    this.requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }

  stepMs(): number {
    return this.axis.stepMs();
  }

  /** Pane x → chart time snapped to a bar, ms. */
  xToTime(x: number): number | null {
    const t = this.axis.xToTime(x);
    return t === null ? null : this.axis.snapTime(t);
  }

  /** Pane y → price. */
  yToPrice(y: number): number | null {
    return this.series?.coordinateToPrice(y) ?? null;
  }

  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    const hit = this.pick(x, y);
    return hit && { cursorStyle: CURSOR[hit.part], externalId: hit.id, zOrder: "top" };
  }

  /** The saved measurement part under the pane point, the selected one first. */
  pick(x: number, y: number): MeasureHit | null {
    const saved = this.drawn.filter((item) => item.id !== LIVE_ID);
    saved.sort((a, b) => Number(b.id === this.selectedId) - Number(a.id === this.selectedId));
    for (const item of saved) {
      const near = (px: number, py: number) => Math.abs(x - px) <= HIT_PX && Math.abs(y - py) <= HIT_PX;
      if (item.remove && x >= item.remove.x && x <= item.remove.x + DELETE_PX && y >= item.remove.y && y <= item.remove.y + DELETE_PX) {
        return { id: item.id, part: "delete" };
      }
      if (near(item.x1, item.y1)) return { id: item.id, part: "a" };
      if (near(item.x2, item.y2)) return { id: item.id, part: "b" };
      const { label } = item;
      const inLabel = x >= label.x && x <= label.x + label.w && y >= label.y && y <= label.y + label.h;
      const inBox =
        x >= Math.min(item.x1, item.x2) - 2 &&
        x <= Math.max(item.x1, item.x2) + 2 &&
        y >= Math.min(item.y1, item.y2) - 2 &&
        y <= Math.max(item.y1, item.y2) + 2;
      if (inLabel || inBox) return { id: item.id, part: "body" };
    }
    return null;
  }

  private draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      this.drawn = [];
      for (const measure of this.measures) {
        const shown = this.draft?.id === measure.id ? this.draft : measure;
        this.drawOne(ctx, mediaSize, shown, shown.id === this.selectedId);
      }
      if (this.live) this.drawOne(ctx, mediaSize, { ...this.live, id: LIVE_ID }, false);
    });
  }

  private drawOne(
    ctx: CanvasRenderingContext2D,
    pane: { width: number; height: number },
    measure: ChartMeasure,
    selected: boolean,
  ): void {
    const { series } = this;
    if (!series) return;
    const x1 = this.axis.timeToX(measure.a.t);
    const x2 = this.axis.timeToX(measure.b.t);
    const y1 = series.priceToCoordinate(measure.a.price);
    const y2 = series.priceToCoordinate(measure.b.price);
    if (x1 === null || x2 === null || y1 === null || y2 === null) return;

    const measurement = chartMeasure.measure(measure.a, measure.b, this.axis.stepMs());
    const up = measurement.change >= 0;
    const color = up ? UP_COLOR : DOWN_COLOR;
    const lines = chartMeasure.describe(measurement, (price) => series.priceFormatter().format(price));
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;

    ctx.fillStyle = up ? UP_FILL : DOWN_FILL;
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.max(1, Math.abs(x2 - x1)), Math.max(1, Math.abs(y2 - y1)));
    if (selected) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(Math.min(x1, x2) + 0.5, Math.min(y1, y2) + 0.5, Math.abs(x2 - x1), Math.abs(y2 - y1));
      ctx.setLineDash([]);
    }

    // Arrows from the first point's side to the second's, through the middle.
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = selected ? 2 : 1;
    this.arrow(ctx, midX, y1, midX, y2);
    this.arrow(ctx, x1, midY, x2, midY);

    // The label sits past the box: below a drop, above a rise, inside the pane.
    ctx.font = LABEL_FONT;
    ctx.textBaseline = "middle";
    const w = Math.max(...lines.map((line) => ctx.measureText(line).width)) + PADDING * 2;
    const h = lines.length * LINE_HEIGHT + PADDING;
    const room = selected ? DELETE_PX + GAP : 0;
    const rawY = up ? Math.min(y1, y2) - GAP - h : Math.max(y1, y2) + GAP;
    const y = Math.min(Math.max(rawY, 2), pane.height - h - 2);
    const x = Math.min(Math.max(midX - w / 2, 2), pane.width - w - room - 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    lines.forEach((line, index) => ctx.fillText(line, x + w / 2, y + PADDING / 2 + LINE_HEIGHT * (index + 0.5)));
    ctx.textAlign = "left";

    const drawn: Drawn = { id: measure.id, label: { h, w, x, y }, x1, x2, y1, y2 };
    if (selected) {
      this.handle(ctx, x1, y1, color);
      this.handle(ctx, x2, y2, color);
      drawn.remove = { x: x + w + GAP, y: y + (h - DELETE_PX) / 2 };
      this.deleteButton(ctx, drawn.remove.x, drawn.remove.y);
    }
    this.drawn.push(drawn);
  }

  private handle(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.fillRect(x - HANDLE_PX / 2, y - HANDLE_PX / 2, HANDLE_PX, HANDLE_PX);
    ctx.strokeRect(x - HANDLE_PX / 2, y - HANDLE_PX / 2, HANDLE_PX, HANDLE_PX);
  }

  /** A white button with a red bin, the same look as the drawings' close button. */
  private deleteButton(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = DOWN_COLOR;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, DELETE_PX - 1, DELETE_PX - 1, 4);
    ctx.fill();
    ctx.stroke();
    const inset = 3;
    const scale = (DELETE_PX - inset * 2) / 24;
    ctx.save();
    ctx.translate(x + inset, y + inset);
    ctx.scale(scale, scale);
    ctx.fillStyle = DOWN_COLOR;
    ctx.fill(new Path2D(DELETE_ICON));
    ctx.restore();
  }

  /** A line from (ax, ay) to (bx, by) with a head at b; nothing when the two meet. */
  private arrow(ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number): void {
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1) return;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    if (length < ARROW_PX * 2) return;
    const angle = Math.atan2(by - ay, bx - ax);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - ARROW_PX * Math.cos(angle - Math.PI / 6), by - ARROW_PX * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(bx - ARROW_PX * Math.cos(angle + Math.PI / 6), by - ARROW_PX * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
  }
}
