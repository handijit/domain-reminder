import { todayIso } from "@handijitcom/app-kit";
import { toInstant } from "@handijitcom/data";
import { addDays, formatDateTime, zonedTimeToInstant } from "@handijitcom/date";

// The module's time rules over the shared owners (ORTAK §5): calendar arithmetic and the
// company's wall clock are `@handijitcom/date`'s, "today" is `@handijitcom/app-kit`'s,
// instants are `@handijitcom/data`'s ISO 8601 UTC texts. Nothing here reads the computer's own
// time zone.

/** Today in the company's time zone, at an instant. */
const todayAt = (now: string, timeZone: string): string =>
  todayIso(now, timeZone);

/** The instant the company's wall clock shows `clock` (`HH:MM`) on `day`. */
const instantAt = (day: string, clock: string, timeZone: string): string =>
  toInstant(zonedTimeToInstant(day, clock, { timeZone }));

/** The last instant of `day` in the company's time zone. */
const endOfDay = (day: string, timeZone: string): string =>
  toInstant(zonedTimeToInstant(addDays(day, 1), "00:00", { timeZone }) - 1);

/** The wall clock (`HH:MM`) an instant shows in the company's time zone. */
const clockAt = (instant: string, timeZone: string): string =>
  formatDateTime(Date.parse(instant), { timeZone }).slice(-5);

/** `instant` moved by `ms` milliseconds. */
const later = (instant: string, ms: number): string =>
  toInstant(Date.parse(instant) + ms);

export { clockAt, endOfDay, instantAt, later, todayAt };
