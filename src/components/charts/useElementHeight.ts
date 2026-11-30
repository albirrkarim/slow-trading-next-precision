"use client";

import { useEffect, useState, type RefObject } from "react";

interface Size {
  width: number;
  height: number;
}

/**
 * The element's own content size, followed as it resizes. Returns
 * `fallback` before the first measurement.
 */
export function useElementSize(ref: RefObject<HTMLElement | null>, fallback: Size): Size {
  const [size, setSize] = useState(fallback);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return () => {};
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      const height = Math.floor(entry.contentRect.height);
      if (width > 0 && height > 0) {
        setSize((current) => (current.width === width && current.height === height ? current : { height, width }));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}

/**
 * The element's own content height, followed as it resizes. Returns
 * `fallback` before the first measurement. Use it for a chart that fills a
 * box whose height the layout decides (a grid cell, a flex item).
 */
export function useElementHeight(ref: RefObject<HTMLElement | null>, fallback: number): number {
  return useElementSize(ref, { height: fallback, width: 0 }).height;
}
