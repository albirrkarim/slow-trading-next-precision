"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * The element's own content height, followed as it resizes. Returns
 * `fallback` before the first measurement. Use it for a chart that fills a
 * box whose height the layout decides (a grid cell, a flex item).
 */
export function useElementHeight(ref: RefObject<HTMLElement | null>, fallback: number): number {
  const [height, setHeight] = useState(fallback);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return () => {};
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry.contentRect.height);
      if (next > 0) setHeight(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return height;
}
