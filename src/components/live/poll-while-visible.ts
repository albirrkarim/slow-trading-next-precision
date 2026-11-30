/**
 * Calls `task` every `ms` while the tab is visible. A hidden tab skips its
 * turns; when it is shown again, `task` runs at once if a turn was missed.
 * Returns the function that stops it.
 */
export function pollWhileVisible(task: () => void, ms: number): () => void {
  let lastRun = Date.now();
  const run = () => {
    lastRun = Date.now();
    task();
  };
  const timer = window.setInterval(() => {
    if (document.visibilityState === "visible") run();
  }, ms);
  const onVisibility = () => {
    if (document.visibilityState === "visible" && Date.now() - lastRun >= ms) run();
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
