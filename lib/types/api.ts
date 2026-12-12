import type { ReminderService } from "../shared/service/reminder-service";

/**
 * What a screen calls across a process: the reminder service without `run` (the timer's, in
 * the process that owns the store) and `subscribe` (a listener does not cross a process).
 */
type ReminderApi = Omit<ReminderService, "run" | "subscribe">;

/** A method name of `ReminderApi`. */
type ReminderMethod = keyof ReminderApi;

export type { ReminderApi, ReminderMethod };
