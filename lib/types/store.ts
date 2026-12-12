import type { CalendarRule } from "@handijitcom/recurrence";

import type { DecisionId, ManualReminderId, ReminderId, TaskId } from "./ids";
import type {
  Reminder,
  ReminderCounts,
  ReminderPage,
  ReminderQuery,
  Severity,
} from "./reminder";
import type { RuleSettings } from "./rule";
import type { Task, TaskPage, TaskQuery } from "./task";

/** A value, or a promise of it: a store may live in another process behind IPC. */
type MaybePromise<T> = T | Promise<T>;

/** An inbox row to write; the service gives it its id and its times. */
type NewReminder = Reminder;

/** The fields of an inbox row that change; its id, rule, key and creation never do. */
type ReminderPatch = Partial<
  Omit<Reminder, "id" | "ruleId" | "key" | "createdAt">
>;

/** What the user decided about a rule's reminder (`done`, `snoozed`, or only a note). */
type DecisionStatus = "open" | "snoozed" | "done";

/**
 * The user's decision on one reminder of a rule (`reminder_decision`, synced): the reminder
 * itself is made again from the rule on every computer, the decision travels. A status holds
 * for the due day it was made on (a date reminder whose day moved starts over); a snooze holds
 * for its stage too (a new stage wakes it).
 */
type ReminderDecision = {
  id: DecisionId;
  version: number;
  ruleId: string;
  key: string;
  /** The due day the status was decided for; null for a threshold reminder. */
  dueDay: string | null;
  /** The stage a snooze was decided at. */
  stage: string;
  status: DecisionStatus;
  snoozedUntil: string | null;
  note: string;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A decision to write: matched to the live row of its rule and key, or added. */
type DecisionWrite = Pick<
  ReminderDecision,
  | "ruleId"
  | "key"
  | "dueDay"
  | "stage"
  | "status"
  | "snoozedUntil"
  | "note"
  | "closedAt"
>;

/** The status of the user's own reminder. */
type ManualStatus = "open" | "snoozed" | "done";

/** The user's own reminder (`reminder_manual`, synced). */
type ManualReminder = {
  id: ManualReminderId;
  version: number;
  title: string;
  note: string;
  severity: Severity;
  status: ManualStatus;
  /** When it is due (ISO 8601 UTC). */
  dueAt: string;
  snoozedUntil: string | null;
  recurrence: CalendarRule | null;
  target: Reminder["target"];
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** The fields of an own reminder a write sets. */
type ManualFields = Omit<
  ManualReminder,
  "id" | "version" | "createdAt" | "updatedAt"
>;

/** The fields of a task a write sets. */
type TaskFields = Omit<Task, "id" | "version" | "createdAt" | "updatedAt">;

/**
 * A write to a synced record under the optimistic lock (ORTAK §3): `update` and `remove` (a
 * soft delete) name the version they read.
 */
type RecordWrite<I, F> =
  | { op: "insert"; id: I; values: F }
  | { op: "update"; id: I; version: number; patch: Partial<F> }
  | { op: "remove"; id: I; version: number };

/** Writes that belong together; a store applies them in one transaction. */
type ReminderChanges = {
  /** Inbox rows to add. */
  inserts?: readonly NewReminder[];
  updates?: readonly { id: ReminderId; patch: ReminderPatch }[];
  /** Inbox rows to delete (an own reminder that was deleted, purged closed rows). */
  deletes?: readonly ReminderId[];
  decisions?: readonly DecisionWrite[];
  manuals?: readonly RecordWrite<ManualReminderId, ManualFields>[];
  tasks?: readonly RecordWrite<TaskId, TaskFields>[];
};

/**
 * Where the reminders are kept: the inbox (this installation's rows), the user's synced
 * records (the rules' settings, the decisions, the own reminders, the tasks) and the service's
 * own state. The SQLite store of `/sqlite` over the program's data context, the one of
 * `/testing` over an in-memory database, or a proxy to either in another process. Every method
 * may answer synchronously or with a promise.
 */
type ReminderStore = {
  /** A value of the service's own state (the settings, the last digest day); null when unset. */
  readState: (key: string) => MaybePromise<string | null>;
  /** Writes a state value; null removes it. */
  writeState: (key: string, value: string | null) => MaybePromise<void>;
  /** Every rule the user changed. */
  ruleSettings: () => MaybePromise<RuleSettings[]>;
  /** Writes a rule's settings (all fields null returns the rule to the program's defaults). */
  saveRuleSettings: (settings: RuleSettings) => MaybePromise<void>;
  /** Every inbox row of a rule (`""`: the own reminders), whatever its status. */
  rowsOfRule: (ruleId: string) => MaybePromise<Reminder[]>;
  /**
   * What delivery has to look at, at `now`: snoozed rows whose time has come, and open ones
   * that have fired but not yet been notified for their stage.
   */
  pending: (now: string) => MaybePromise<Reminder[]>;
  get: (id: ReminderId) => MaybePromise<Reminder | null>;
  list: (query: ReminderQuery, now: string) => MaybePromise<ReminderPage>;
  counts: (now: string, today: string) => MaybePromise<ReminderCounts>;
  /** Deletes inbox rows closed before `closedBefore`; answers how many. */
  purge: (closedBefore: string) => MaybePromise<number>;
  /** The live decisions on a rule's reminders. */
  decisions: (ruleId: string) => MaybePromise<ReminderDecision[]>;
  /** Every live own reminder. */
  manuals: () => MaybePromise<ManualReminder[]>;
  getManual: (id: ManualReminderId) => MaybePromise<ManualReminder | null>;
  tasks: (query: TaskQuery) => MaybePromise<TaskPage>;
  getTask: (id: TaskId) => MaybePromise<Task | null>;
  /** The live open tasks with a due date on or before `until`. */
  dueTasks: (until: string) => MaybePromise<Task[]>;
  /** Applies the writes in one transaction. */
  apply: (changes: ReminderChanges) => MaybePromise<void>;
};

/** A store that answers every method synchronously (the SQLite and in-memory stores). */
type SyncReminderStore = {
  [Method in keyof ReminderStore]: (
    ...args: Parameters<ReminderStore[Method]>
  ) => Awaited<ReturnType<ReminderStore[Method]>>;
};

export type {
  DecisionStatus,
  DecisionWrite,
  ManualFields,
  ManualReminder,
  ManualStatus,
  MaybePromise,
  NewReminder,
  RecordWrite,
  ReminderChanges,
  ReminderDecision,
  ReminderPatch,
  ReminderStore,
  SyncReminderStore,
  TaskFields,
};
