import type { Id } from "@handijitcom/data";

/**
 * An inbox row's id (`reminder_item`). The inbox is rebuilt from the rules, the decisions and
 * the own reminders on every computer, so this id is this installation's own: keep it for a
 * screen's actions, never in another record.
 */
type ReminderId = Id<"reminder.item">;

/** The id of the user's own reminder (`reminder_manual`, synced). */
type ManualReminderId = Id<"reminder.manual">;

/** The id of a task (`reminder_task`, synced). */
type TaskId = Id<"reminder.task">;

/** The id of the user's decision on a rule's reminder (`reminder_decision`, synced). */
type DecisionId = Id<"reminder.decision">;

export type { DecisionId, ManualReminderId, ReminderId, TaskId };
