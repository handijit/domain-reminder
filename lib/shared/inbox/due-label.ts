import { fillText } from "@handijitcom/app-kit";
import { daysBetween } from "@handijitcom/date";

import type { Reminder } from "../../types/reminder";
import type { ReminderTexts } from "../texts/reminder.texts";
import { todayAt } from "../time/time";

type DueTexts = Pick<
  ReminderTexts,
  "dueIn" | "dueToday" | "dueTomorrow" | "overdueBy" | "overdueAt" | "threshold"
>;

const dayLabel = (days: number, texts: DueTexts): string =>
  days < 0
    ? fillText(texts.overdueBy, { days: -days })
    : days === 0
      ? texts.dueToday
      : days === 1
        ? texts.dueTomorrow
        : fillText(texts.dueIn, { days });

/**
 * When a reminder is due, in words: "3 gün kaldı", "Bugün", "Yarın", "2 gün gecikti"; for the
 * user's own reminder with a time, "Süresi geçti" once the instant has passed; "Sınırda" for a
 * threshold reminder. Days are counted in the company's time zone.
 */
const dueLabel = (
  reminder: Pick<Reminder, "dueDay" | "dueAt">,
  now: string,
  texts: DueTexts,
  timeZone: string
): string => {
  const today = todayAt(now, timeZone);
  if (reminder.dueDay !== null) {
    return dayLabel(daysBetween(today, reminder.dueDay), texts);
  }
  if (reminder.dueAt !== null) {
    return reminder.dueAt < now
      ? texts.overdueAt
      : dayLabel(daysBetween(today, todayAt(reminder.dueAt, timeZone)), texts);
  }
  return texts.threshold;
};

/** Whether a reminder is past its due day (in the company's time zone) or instant. */
const isOverdue = (
  reminder: Pick<Reminder, "dueDay" | "dueAt">,
  now: string,
  timeZone: string
): boolean =>
  reminder.dueDay !== null
    ? reminder.dueDay < todayAt(now, timeZone)
    : reminder.dueAt !== null && reminder.dueAt < now;

export { dueLabel, isOverdue };
