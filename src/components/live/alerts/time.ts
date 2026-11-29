/** "just now", "4 min ago", "3 h ago", "2 d ago" for a past timestamp in ms. */
export function relativeTime(t: number, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - t) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}
