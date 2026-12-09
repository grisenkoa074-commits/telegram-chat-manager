export interface ScheduleConfig {
  start: string;
  end: string;
  timezone: string;
}

/** Returns true when local wall-clock time is inside [start, end). Supports overnight shifts. */
export function isWorkingTime(now: Date, cfg: ScheduleConfig): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: cfg.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(now);
    const hour = Number(parts.find(p => p.type === "hour")?.value ?? 0);
    const minute = Number(parts.find(p => p.type === "minute")?.value ?? 0);
    const current = hour * 60 + minute;
    const start = parseTime(cfg.start);
    const end = parseTime(cfg.end);
    if (start === end) return true;
    return start < end ? current >= start && current < end : current >= start || current < end;
  } catch {
    // Invalid IANA timezone: fail closed rather than accidentally enable automation.
    return false;
  }
}

function parseTime(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error("Time must use HH:MM");
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new Error("Invalid time");
  return hour * 60 + minute;
}
