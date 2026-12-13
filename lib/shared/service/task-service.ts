import { DEFAULT_TIME_ZONE, mergeTexts } from "@handijitcom/app-kit";
import { newId, nowUtc } from "@handijitcom/data";

import type { TaskId } from "../../types/ids";
import type { SyncReminderStore, TaskFields } from "../../types/store";
import type {
  Task,
  TaskInput,
  TaskKindDefinition,
  TaskListQuery,
  TaskPage,
  TaskPatch,
} from "../../types/task";
import { normalizeTaskQuery } from "../inbox/query";
import type {
  ReminderTextOverrides,
  ReminderTexts,
} from "../texts/reminder.texts";
import { REMINDER_TEXTS } from "../texts/reminder.texts";
import { todayAt } from "../time/time";
import { createTaskRules } from "./task-rules";

/** The part of a synchronous store the task service uses. */
type TaskStore = Pick<SyncReminderStore, "tasks" | "getTask" | "apply">;

/** What `createTaskService` takes. */
type TaskServiceOptions = {
  /** A synchronous store: `/sqlite`'s over the engine's context, or `/testing`'s. */
  store: TaskStore;
  /** The engine's task types and their rules, as for the reminder service. Default none. */
  taskKinds?: readonly TaskKindDefinition[];
  /** The clock, as ISO 8601 UTC instants. Default `@handijitcom/data`'s `nowUtc`. */
  now?: () => string;
  /** The company's time zone (ORTAK §5), for the list's "today". Default `Europe/Istanbul`. */
  timeZone?: string;
  /** The signed-in user, kept as a task's `createdBy`. */
  actor?: () => string | null;
  /** The program's words over `REMINDER_TEXTS`. */
  texts?: ReminderTextOverrides;
  /**
   * Called after a write. The reminder service's task rule (`reminder.task`) sees the change on
   * its next run; a host that wants it at once runs it from here once the transaction commits.
   */
  onChange?: () => void;
};

/**
 * The tasks of the reminder service, answered synchronously, for an engine that writes them
 * inside its own SQLite transaction. The same rules: checked fields, a kind's result note on
 * completion (E17), one open task per record for a one-open kind (G13), the version read
 * (data's `VERSION_CONFLICT`), the same refusals.
 */
type TaskService = {
  listTasks: (query?: TaskListQuery) => TaskPage;
  getTask: (id: TaskId) => Task;
  addTask: (input: TaskInput) => Task;
  /** Changes an open task; `version` is the one read. */
  updateTask: (id: TaskId, version: number, patch: TaskPatch) => Task;
  /** Completes an open task; a kind that needs a result note refuses without one. */
  completeTask: (id: TaskId, version: number, resultNote?: string) => Task;
  cancelTask: (id: TaskId, version: number, resultNote?: string) => Task;
  reopenTask: (id: TaskId, version: number) => Task;
  /** Deletes a task (soft: it stays in the bin and in the journal). */
  removeTask: (id: TaskId, version: number) => void;
};

/**
 * The synchronous task service over a synchronous store. Throws `RangeError` for a malformed
 * or repeated kind.
 */
const createTaskService = ({
  store,
  taskKinds = [],
  now: clock = nowUtc,
  timeZone = DEFAULT_TIME_ZONE,
  actor = () => null,
  texts: overrides,
  onChange = () => undefined,
}: TaskServiceOptions): TaskService => {
  const texts: ReminderTexts = mergeTexts(REMINDER_TEXTS, overrides);
  const rules = createTaskRules({
    texts,
    taskKinds,
    actor,
    caller: "createTaskService",
  });

  const getTask = (id: TaskId): Task => {
    const task = store.getTask(id);
    if (task === null) throw rules.refuse("taskNotFound");
    return task;
  };

  const assertSingleOpen = (
    task: Pick<Task, "kind" | "target"> & { id?: TaskId }
  ): void => {
    const query = rules.openQuery(task);
    if (query !== null) rules.assertNoOtherOpen(task.id, store.tasks(query));
  };

  const write = (
    id: TaskId,
    version: number,
    patch: Partial<TaskFields>,
    check: (task: Task) => void,
    open = true
  ): Task => {
    const task = getTask(id);
    if (open && task.status !== "open") throw rules.refuse("taskClosed");
    check(task);
    store.apply({ tasks: [{ op: "update", id, version, patch }] });
    onChange();
    return getTask(id);
  };

  const close =
    (status: "done" | "cancelled") =>
    (id: TaskId, version: number, resultNote?: string): Task => {
      const note = rules.textOf(resultNote);
      return write(
        id,
        version,
        { status, resultNote: note, closedAt: clock() },
        (task) => {
          if (status === "done") rules.assertResultNote(task, note);
        }
      );
    };

  return {
    listTasks: (query) =>
      store.tasks(normalizeTaskQuery(query, todayAt(clock(), timeZone))),
    getTask,
    addTask: (input) => {
      const id = newId<"reminder.task">();
      const values = rules.newTask(input);
      assertSingleOpen(values);
      store.apply({ tasks: [{ op: "insert", id, values }] });
      onChange();
      return getTask(id);
    },
    updateTask: (id, version, change) => {
      const patch = rules.taskPatch(change);
      return write(id, version, patch, (task) => {
        if (patch.kind !== undefined || patch.target !== undefined) {
          assertSingleOpen({
            id,
            kind: patch.kind === undefined ? task.kind : patch.kind,
            target: patch.target === undefined ? task.target : patch.target,
          });
        }
      });
    },
    completeTask: close("done"),
    cancelTask: close("cancelled"),
    reopenTask: (id, version) =>
      write(
        id,
        version,
        { status: "open", closedAt: null },
        (task) => {
          assertSingleOpen(task);
        },
        false
      ),
    removeTask: (id, version) => {
      getTask(id);
      store.apply({ tasks: [{ op: "remove", id, version }] });
      onChange();
    },
  };
};

export type { TaskService, TaskServiceOptions, TaskStore };
export { createTaskService };
