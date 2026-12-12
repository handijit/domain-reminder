import { fillText } from "@handijitcom/app-kit";

import type { ReminderId } from "../../types/ids";
import type { Reminder, ReminderCounts, Severity } from "../../types/reminder";
import type { ReminderTexts } from "../texts/reminder.texts";

/** The daily digest, as a desktop notification. */
type Digest = {
  /** Nothing is due: the notification is skipped. */
  isEmpty: boolean;
  title: string;
  /** The notification's body: the numbers on one line. */
  body: string;
  severity: Severity;
  reminderIds: ReminderId[];
};

/**
 * The daily digest from the inbox's numbers and its first due reminders (the gravest first, as
 * the inbox lists them).
 */
const buildDigest = (
  counts: ReminderCounts,
  top: readonly Reminder[],
  { texts }: { texts: ReminderTexts }
): Digest => {
  const isEmpty = counts.due === 0;
  const numbers = isEmpty
    ? texts.digestNothing
    : [
        fillText(texts.digestDue, { count: counts.due }),
        ...(counts.overdue > 0
          ? [fillText(texts.digestOverdue, { count: counts.overdue })]
          : []),
      ].join(" · ");
  return {
    isEmpty,
    title: texts.digestTitle,
    body: numbers,
    severity:
      counts.critical > 0
        ? "critical"
        : counts.overdue > 0
          ? "warning"
          : "info",
    reminderIds: top.map((reminder) => reminder.id),
  };
};

export type { Digest };
export { buildDigest };
