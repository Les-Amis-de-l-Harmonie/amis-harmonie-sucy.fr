const paris = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function parisTime(now: Date): { day: string; time: string } {
  const parts = Object.fromEntries(
    paris.formatToParts(now).map(({ type, value }) => [type, value])
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

export function validWindow(start: unknown, end: unknown): boolean {
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  return (
    typeof start === "string" &&
    typeof end === "string" &&
    time.test(start) &&
    time.test(end) &&
    start < end
  );
}

export function inWindow(now: Date, start: string, end: string): boolean {
  const { time } = parisTime(now);
  return validWindow(start, end) && time >= start && time < end;
}

export function monthsAgo(now: Date, months: number): string {
  const past = new Date(now);
  const day = past.getUTCDate();
  past.setUTCDate(1);
  past.setUTCMonth(past.getUTCMonth() - months);
  const end = new Date(past);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  past.setUTCDate(Math.min(day, end.getUTCDate()));
  return past.toISOString();
}

export function canonicalTimestamp(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const iso = date.toISOString();
  return value === iso || value === iso.replace(".000Z", "Z") ? iso : null;
}
