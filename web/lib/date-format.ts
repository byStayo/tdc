// Reuse formatters, never formatted results. A report can display hundreds
// of independent dates, including dates on either side of a DST change.
const shortUtc = new Intl.DateTimeFormat("en-US", {month:"short",day:"numeric",timeZone:"UTC"});
const fullUtc = new Intl.DateTimeFormat("en-US", {month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const shortEastern = new Intl.DateTimeFormat("en-US", {month:"short",day:"numeric",timeZone:"America/New_York"});
const fullEastern = new Intl.DateTimeFormat("en-US", {month:"short",day:"numeric",year:"numeric",timeZone:"America/New_York"});

/** Publication clocks use New York time on both server and client. Date-only observations use UTC. */
export function dateLabel(
  value: string | null | undefined,
  short = false,
): string {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return (short ? shortUtc : fullUtc).format(date);
}

// Safari and Node use different connectors ("at" vs ",") and spaces in
// combined date/time strings. Keep the same text on both sides of hydration.
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", timeZoneName: "short",
  month: "short", day: "numeric", year: "numeric",
  hour: "numeric", hour12: true, minute: "2-digit",
});

function publicationClock(value: string | null | undefined, style: "short" | "year" | "time") {
  if (!value) return "Time unavailable";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateLabel(value);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  const parts = Object.fromEntries(eastern.formatToParts(date).map(p => [p.type, p.value]));
  const time = `${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
  if (style === "time") return time;
  const calendar = `${parts.month} ${parts.day}${style === "year" ? ", " + parts.year : ""}`;
  return `${calendar}, ${time} ${parts.timeZoneName}`;
}

export function timestamp(value: string | null | undefined): string {
  return publicationClock(value, "short");
}

export function timestampWithYear(value: string | null | undefined): string {
  return publicationClock(value, "year");
}

export function easternTime(value: string): string {
  return publicationClock(value, "time");
}

export function localDateLabel(value: string | null | undefined, short = false): string {
  if (!value) return "Date unavailable";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateLabel(value, short);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return (short ? shortEastern : fullEastern).format(date);
}

