// The API sends plain dates ("2026-10-05"). Parse them as local dates, not UTC midnight,
// so they never shift a day in the browser.
export function parseDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

const long = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const withYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

export const formatLong = (iso: string) => long.format(parseDate(iso));
export const formatShort = (iso: string) => short.format(parseDate(iso));
export const formatWithYear = (iso: string) => withYear.format(parseDate(iso));
