import { isCalendarDate } from "@handijitcom/data";

import type { ReminderQuery, ReminderView } from "../../types/reminder";
import type { TaskListQuery, TaskQuery, TaskStatus } from "../../types/task";

const VIEWS = new Set<ReminderView>([
  "due",
  "upcoming",
  "snoozed",
  "closed",
  "all",
]);

/** A page request with its defaults applied (limit 50, offset 0) and the search trimmed. */
type NormalizedQuery = Required<Omit<ReminderQuery, "ruleId" | "target">> &
  Pick<ReminderQuery, "ruleId" | "target">;

/**
 * Checks a page request and fills in its defaults; every store reads queries through it.
 * Throws `RangeError` for an unknown view, a limit outside 1–500 or a negative offset.
 */
const normalizeQuery = (query: ReminderQuery): NormalizedQuery => {
  const { view, search = "", limit = 50, offset = 0, ruleId, target } = query;
  if (!VIEWS.has(view)) {
    throw new RangeError(
      `list: view must be due, upcoming, snoozed, closed or all, received ${String(view)}`
    );
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new RangeError(
      `list: limit must be an integer from 1 to 500, received ${String(limit)}`
    );
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError(
      `list: offset must be a non-negative integer, received ${String(offset)}`
    );
  }
  return {
    view,
    search: search.trim(),
    limit,
    offset,
    ...(ruleId === undefined ? {} : { ruleId }),
    ...(target === undefined ? {} : { target }),
  };
};

const TASK_STATUSES = new Set<TaskStatus | "all">([
  "open",
  "done",
  "cancelled",
  "all",
]);

/** A task page request with its defaults applied (open, limit 50, offset 0). */
type NormalizedTaskQuery = Required<
  Pick<TaskQuery, "status" | "search" | "limit" | "offset">
> &
  Pick<TaskQuery, "assigneeUserId" | "target" | "kind" | "dueBefore"> & {
    /** Only the tasks about no record (a `target: null` of the request). */
    withoutTarget?: true;
  };

const TASK_KIND = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Whether `value` is a task type: lower-case letters, digits, `.`, `-` and `_`, at most 64. */
const isTaskKind = (value: unknown): value is string =>
  typeof value === "string" && TASK_KIND.test(value);

/**
 * Checks a task page request and fills in its defaults. `overdue` becomes the open tasks due
 * before `today` (the company's today, which the service passes); a store reads the
 * `dueBefore` it was turned into, and `target: null` the `withoutTarget` it was turned into.
 * Throws `RangeError` for an unknown status, a limit outside 1–500, a negative offset, a
 * malformed type or day, `overdue` without a today, or `withoutTarget` with a target.
 */
const normalizeTaskQuery = (
  query: TaskListQuery = {},
  today?: string
): NormalizedTaskQuery => {
  const {
    status = "open",
    search = "",
    limit = 50,
    offset = 0,
    assigneeUserId,
    target,
    withoutTarget = false,
    kind,
    overdue = false,
    dueBefore,
  } = query;
  if (!TASK_STATUSES.has(status)) {
    throw new RangeError(
      `listTasks: status must be open, done, cancelled or all, received ${String(status)}`
    );
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new RangeError(
      `listTasks: limit must be an integer from 1 to 500, received ${String(limit)}`
    );
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError(
      `listTasks: offset must be a non-negative integer, received ${String(offset)}`
    );
  }
  if (typeof withoutTarget !== "boolean") {
    throw new RangeError(
      `listTasks: withoutTarget must be true or false, received ${String(withoutTarget)}`
    );
  }
  if (withoutTarget && target !== undefined && target !== null) {
    throw new RangeError(
      "listTasks: withoutTarget asks for the tasks about no record, it takes no target"
    );
  }
  if (kind !== undefined && kind !== null && !isTaskKind(kind)) {
    throw new RangeError(
      `listTasks: kind must be a task type key, received ${JSON.stringify(kind)}`
    );
  }
  if (dueBefore !== undefined && !isCalendarDate(dueBefore)) {
    throw new RangeError(
      `listTasks: dueBefore must be a calendar day (YYYY-MM-DD), received ${String(dueBefore)}`
    );
  }
  if (overdue === true && (today === undefined || !isCalendarDate(today))) {
    throw new RangeError(
      "listTasks: overdue needs today (the service's listTasks fills it in)"
    );
  }
  const before =
    overdue === true &&
    (dueBefore === undefined || (today as string) < dueBefore)
      ? today
      : dueBefore;
  return {
    status: overdue === true ? "open" : status,
    search: search.trim(),
    limit,
    offset,
    ...(assigneeUserId === undefined ? {} : { assigneeUserId }),
    ...(target === undefined || target === null ? {} : { target }),
    ...(withoutTarget || target === null
      ? { withoutTarget: true as const }
      : {}),
    ...(kind === undefined ? {} : { kind }),
    ...(before === undefined ? {} : { dueBefore: before }),
  };
};

export type { NormalizedQuery, NormalizedTaskQuery };
export { isTaskKind, normalizeQuery, normalizeTaskQuery };
