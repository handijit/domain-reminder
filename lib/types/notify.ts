import type { ReminderId } from "./ids";
import type { Severity } from "./reminder";

/** A desktop notification the service asks for. */
type ReminderNotification = {
  /** `reminder`: one reminder; `summary`: several at once; `digest`: the daily digest. */
  kind: "reminder" | "summary" | "digest";
  title: string;
  body: string;
  severity: Severity;
  /** The reminders it is about (empty for a digest of nothing new). */
  reminderIds: readonly ReminderId[];
};

/**
 * Shows desktop notifications: the Electron notifier of `/electron`, the recording one of
 * `/testing`, or a function that forwards to Electron's main process from another process.
 */
type ReminderNotifier = {
  notify: (notification: ReminderNotification) => void | Promise<void>;
};

export type { ReminderNotification, ReminderNotifier };
