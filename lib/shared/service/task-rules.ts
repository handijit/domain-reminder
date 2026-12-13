import { isCalendarDate } from "@handijitcom/data";

import type { TaskId } from "../../types/ids";
import type { ReminderTarget } from "../../types/reminder";
import type { TaskFields } from "../../types/store";
import type {
  Task,
  TaskInput,
  TaskKindDefinition,
  TaskPage,
  TaskPatch,
  TaskQuery,
} from "../../types/task";
import { reminderError } from "../errors/reminder-error";
import type { ReminderRefusal } from "../errors/reminder-error";
import { isTaskKind } from "../inbox/query";
import type { ReminderTexts } from "../texts/reminder.texts";
import { isReminderTarget } from "../validation/target";

/** The longest title, note or description kept. */
const MAX_TEXT = 2000;

/** What `createTaskRules` answers. */
type TaskRules = {
  refuse: (
    reason: ReminderRefusal,
    field?: string
  ) => ReturnType<typeof reminderError>;
  assertTitle: (title: unknown) => string;
  assertTarget: (target: unknown) => ReminderTarget | null;
  textOf: (value: unknown) => string;
  newTask: (input: TaskInput) => TaskFields;
  taskPatch: (change: TaskPatch) => Partial<TaskFields>;
  assertResultNote: (task: Pick<Task, "kind">, note: string) => void;
  openQuery: (task: Pick<Task, "kind" | "target">) => TaskQuery | null;
  assertNoOtherOpen: (id: TaskId | undefined, open: TaskPage) => void;
};

/**
 * The task rules both task services keep (the reminder service's promises and the synchronous
 * one of `/sqlite`): the fields' checks, the kinds' result note (E17) and one open task per
 * record (G13). Throws `RangeError` for a malformed or repeated kind; `caller` names the
 * service in that message.
 */
const createTaskRules = ({
  texts,
  taskKinds,
  actor,
  caller,
}: {
  texts: ReminderTexts;
  taskKinds: readonly TaskKindDefinition[];
  actor: () => string | null;
  caller: string;
}): TaskRules => {
  const kinds = new Map<string, TaskKindDefinition>();
  for (const kind of taskKinds) {
    if (!isTaskKind(kind.id)) {
      throw new RangeError(
        `${caller}: a task kind id must be lower-case letters, digits, ".", "-" and "_" (at most 64), received ${JSON.stringify(kind.id)}`
      );
    }
    if (kinds.has(kind.id)) {
      throw new RangeError(`${caller}: two task kinds have the id ${kind.id}`);
    }
    kinds.set(kind.id, kind);
  }

  const refuse = (
    reason: ReminderRefusal,
    field?: string
  ): ReturnType<typeof reminderError> =>
    reminderError(
      texts,
      reason,
      field === undefined
        ? {}
        : { fields: [{ field, message: texts.errors[reason] }] }
    );

  const assertTitle = (title: unknown): string => {
    if (typeof title !== "string" || title.trim() === "") {
      throw refuse("titleRequired", "title");
    }
    return title.trim().slice(0, MAX_TEXT);
  };

  const assertTarget = (target: unknown): ReminderTarget | null => {
    if (target === undefined || target === null) return null;
    if (!isReminderTarget(target)) throw refuse("invalidTarget", "target");
    return { type: target.type, id: target.id };
  };

  const assertDueDate = (dueDate: unknown): string | null => {
    if (dueDate === undefined || dueDate === null) return null;
    if (!isCalendarDate(dueDate)) throw refuse("invalidDate", "dueDate");
    return dueDate;
  };

  const textOf = (value: unknown): string =>
    typeof value === "string" ? value.trim().slice(0, MAX_TEXT) : "";

  const assertKind = (kind: unknown): string | null => {
    if (kind === undefined || kind === null) return null;
    if (typeof kind === "string" && kind.trim() === "") return null;
    if (!isTaskKind(kind)) throw refuse("invalidKind", "kind");
    return kind;
  };

  /** A new open task's fields, checked. */
  const newTask = (input: TaskInput): TaskFields => ({
    title: assertTitle(input.title),
    description: textOf(input.description),
    kind: assertKind(input.kind),
    target: assertTarget(input.target),
    assigneeUserId:
      typeof input.assigneeUserId === "string" && input.assigneeUserId !== ""
        ? input.assigneeUserId
        : null,
    dueDate: assertDueDate(input.dueDate),
    status: "open",
    resultNote: "",
    closedAt: null,
    createdBy: actor(),
  });

  /** The fields a change to an open task writes, checked. */
  const taskPatch = (change: TaskPatch): Partial<TaskFields> => {
    const patch: Partial<TaskFields> = {};
    if (change.title !== undefined) patch.title = assertTitle(change.title);
    if (change.description !== undefined) {
      patch.description = textOf(change.description);
    }
    if (change.kind !== undefined) patch.kind = assertKind(change.kind);
    if (change.target !== undefined) patch.target = assertTarget(change.target);
    if (change.assigneeUserId !== undefined) {
      patch.assigneeUserId =
        change.assigneeUserId === "" ? null : change.assigneeUserId;
    }
    if (change.dueDate !== undefined) {
      patch.dueDate = assertDueDate(change.dueDate);
    }
    return patch;
  };

  /** Refuses to complete a task whose type needs a result note without one. */
  const assertResultNote = (task: Pick<Task, "kind">, note: string): void => {
    if (
      note === "" &&
      typeof task.kind === "string" &&
      kinds.get(task.kind)?.resultNoteRequired === true
    ) {
      throw refuse("resultNoteRequired", "resultNote");
    }
  };

  /**
   * The open tasks to read for a one-open-per-record type (tasks about no record count as one
   * record); null for any other task.
   */
  const openQuery = (task: Pick<Task, "kind" | "target">): TaskQuery | null =>
    typeof task.kind !== "string" || kinds.get(task.kind)?.singleOpen !== true
      ? null
      : {
          status: "open",
          kind: task.kind,
          ...(task.target === null
            ? { withoutTarget: true }
            : { target: task.target }),
          limit: 2,
        };

  /** Refuses an open task next to another open one that `openQuery` found. */
  const assertNoOtherOpen = (id: TaskId | undefined, open: TaskPage): void => {
    const other = open.items.find((item) => item.id !== id);
    if (other !== undefined) {
      throw reminderError(texts, "taskAlreadyOpen", {
        fields: [{ field: "kind", message: texts.errors.taskAlreadyOpen }],
        details: { taskId: other.id },
      });
    }
  };

  return {
    refuse,
    assertTitle,
    assertTarget,
    textOf,
    newTask,
    taskPatch,
    assertResultNote,
    openQuery,
    assertNoOtherOpen,
  };
};

export type { TaskRules };
export { createTaskRules };
