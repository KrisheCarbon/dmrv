/**
 * Field capture clocks (`getCurrentIST`) store India wall time with a Z suffix.
 * The photo watermark reads the UTC fields of that string. Dashboard captions
 * must do the same, or a browser in India shows the time 5 hours 30 minutes late.
 */
export function formatFieldCaptureDateTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const formatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${formatted} IST`;
}
