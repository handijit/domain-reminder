import type { TaskId } from "./ids";
import type { ReminderTarget } from "./reminder";

/** Where a task is: open, done (with its result), or cancelled. */
type TaskStatus = "open" | "done" | "cancelled";

/**
 * A task (the service engine's `messaging.task`): a reminder with someone responsible and a
 * result. It is the user's record (synced). Instants are ISO 8601 UTC, the due date a calendar
 * day.
 */
type Task = {
  id: TaskId;
  /** The optimistic lock (ORTAK §3): pass it back to change the task. */
  version: number;
  title: string;
  description: string;
  /**
   * The engine's type of the task (`feedback.call`, `feedback.complaint`, `approval.unanswered`):
   * a key of lower-case letters, digits, `.`, `-` and `_` (at most 64); null for a task of no
   * type. The service's `taskKinds` give a type its rules (a result note on completion, one open
   * task per record).
   */
  kind: string | null;
  /** The record the task is about. */
  target: ReminderTarget | null;
  /** The responsible user: an `@handijitcom/access` user id; null when nobody is assigned. */
  assigneeUserId: string | null;
  /** The due date (`YYYY-MM-DD`); null when there is none. */
  dueDate: string | null;
  status: TaskStatus;
  /** What came of it, written when it is done or cancelled. */
  resultNote: string;
  /** When it was done or cancelled. */
  closedAt: string | null;
  /** The user who made it (an access user id), or null. */
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A new task. */
type TaskInput = {
  title: string;
  description?: string;
  /** The task's type (`feedback.call`); blank or null for none. */
  kind?: string | null;
  target?: ReminderTarget | null;
  assigneeUserId?: string | null;
  dueDate?: string | null;
};

/** A change to an open task's fields. */
type TaskPatch = Partial<TaskInput>;

/** A page request of the task list. */
type TaskQuery = {
  /** Default `open`. */
  status?: TaskStatus | "all";
  /** Only this user's tasks; `null`: only the unassigned ones. */
  assigneeUserId?: string | null;
  /** Only the tasks about this record. */
  target?: ReminderTarget;
  /**
   * Only the tasks about no record (what the service's `listTasks({ target: null })` asks the
   * store for). Not given together with `target`.
   */
  withoutTarget?: boolean;
  /** Only the tasks of this type; `null`: only the ones of no type. */
  kind?: string | null;
  /**
   * Only the open tasks past their due date (before today in the company's time zone): the
   * list's "overdue" filter. The service fills in today; a store is given `dueBefore` instead.
   */
  overdue?: boolean;
  /** Only the tasks with a due date before this day (`YYYY-MM-DD`). */
  dueBefore?: string;
  /** Words to find in the title, the description and the result note (Turkish letters folded). */
  search?: string;
  /** At most this many rows (1–500). Default 50. */
  limit?: number;
  /** Rows to skip. Default 0. */
  offset?: number;
};

/**
 * The service's task list request (`listTasks`): a store's request whose `target` may also be
 * `null`, only the tasks about no record (the service hands the store `withoutTarget`).
 */
type TaskListQuery = Omit<TaskQuery, "target"> & {
  target?: ReminderTarget | null;
};

/** One page of the task list, the earliest due date first (tasks without one last). */
type TaskPage = {
  items: Task[];
  total: number;
};

/**
 * The rules of one task type, given to the service by the engine:
 * - `resultNoteRequired`: completing a task of this type needs a result note (a complaint, a
 *   satisfaction call; the service engine's E17); `completeTask` without one, and marking its
 *   reminder done, are refused (`INVALID`, reason `resultNoteRequired`). Cancelling is not
 *   completing and needs none.
 * - `singleOpen`: at most one open task of this type per record (an unanswered approval's
 *   reminder, K-4): adding a second, reopening one, or moving one onto a record that has an
 *   open task of the type is refused (`CONFLICT`, reason `taskAlreadyOpen`, the open task's id
 *   in `details.taskId`). Tasks about no record count as one record.
 */
type TaskKindDefinition = {
  /** The type's key (`feedback.call`): lower-case letters, digits, `.`, `-`, `_`; at most 64. */
  id: string;
  /** Default false. */
  resultNoteRequired?: boolean;
  /** Default false. */
  singleOpen?: boolean;
};

export type {
  Task,
  TaskInput,
  TaskKindDefinition,
  TaskListQuery,
  TaskPage,
  TaskPatch,
  TaskQuery,
  TaskStatus,
};
