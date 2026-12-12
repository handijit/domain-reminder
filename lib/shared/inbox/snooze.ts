import { addDays } from "@handijitcom/date";

import type { ReminderTexts } from "../texts/reminder.texts";
import { instantAt, later, todayAt } from "../time/time";

/** A ready-made snooze choice. */
type SnoozePreset = {
  id: "hour" | "three-hours" | "tomorrow" | "next-week";
  label: string;
  /** The instant the reminder comes back (ISO 8601 UTC). */
  until: string;
};

const HOUR_MS = 3_600_000;

/**
 * The snooze choices at `now`: one hour, three hours, tomorrow at the notification time, and a
 * week from today at the notification time, in the company's time zone.
 */
const snoozePresets = (
  now: string,
  notifyTime: string,
  texts: Pick<
    ReminderTexts,
    "snoozeHour" | "snoozeThreeHours" | "snoozeTomorrow" | "snoozeNextWeek"
  >,
  timeZone: string
): SnoozePreset[] => {
  const today = todayAt(now, timeZone);
  return [
    { id: "hour", label: texts.snoozeHour, until: later(now, HOUR_MS) },
    {
      id: "three-hours",
      label: texts.snoozeThreeHours,
      until: later(now, 3 * HOUR_MS),
    },
    {
      id: "tomorrow",
      label: texts.snoozeTomorrow,
      until: instantAt(addDays(today, 1), notifyTime, timeZone),
    },
    {
      id: "next-week",
      label: texts.snoozeNextWeek,
      until: instantAt(addDays(today, 7), notifyTime, timeZone),
    },
  ];
};

export type { SnoozePreset };
export { snoozePresets };
