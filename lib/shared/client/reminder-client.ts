import {
  createLocalClient,
  createServiceClient,
  createServiceDispatcher,
} from "@handijitcom/data";
import type {
  ServiceClient,
  ServiceDispatcher,
  ServiceInvoke,
} from "@handijitcom/data";

import type { ReminderApi, ReminderMethod } from "../../types/api";
import { reviveReminderError } from "../errors/reminder-error";

/**
 * Every method of `ReminderApi`, for `@handijitcom/data`'s service bridge: reads first, then
 * writes. `REMINDER_WRITE_METHODS` names the writes, which a read-only (expired) program
 * refuses; snoozing and marking done are writes too, since they travel to the other computers.
 */
const REMINDER_METHODS: readonly ReminderMethod[] = [
  "list",
  "counts",
  "get",
  "rules",
  "settings",
  "digest",
  "listTasks",
  "getTask",
  "snooze",
  "done",
  "reopen",
  "add",
  "edit",
  "remove",
  "setRule",
  "setSettings",
  "addTask",
  "updateTask",
  "completeTask",
  "cancelTask",
  "reopenTask",
  "removeTask",
  "schedule",
  "cancelScheduled",
];

/** The methods that write. */
const REMINDER_WRITE_METHODS: readonly ReminderMethod[] =
  REMINDER_METHODS.slice(REMINDER_METHODS.indexOf("snooze"));

/** The error revivers of the client: a `ReminderError` comes back as a `ReminderError`. */
const REMINDER_ERROR_REVIVERS = {
  ReminderError: reviveReminderError,
} as const;

/** The service as a screen reaches it: every method answers a promise. */
type ReminderClient = ServiceClient<ReminderApi, ReminderMethod>;

/**
 * The renderer's half of the bridge over the program's `invoke` (one IPC channel carrying the
 * method's name and arguments). A refusal comes back as a `ReminderError` with its code and
 * fields; a stale task version as data's `DataError` (`VERSION_CONFLICT`).
 */
const createReminderClient = (invoke: ServiceInvoke): ReminderClient =>
  createServiceClient<ReminderApi, ReminderMethod>({
    methods: REMINDER_METHODS,
    invoke,
    errors: REMINDER_ERROR_REVIVERS,
  });

/**
 * The owning process's half: answers a client's calls with the service, refuses the writes
 * while `readOnly()` is true (a trial or a subscription that ended), and sends every refusal as
 * plain data so its code and fields cross the process.
 */
const createReminderDispatcher = (
  service: ReminderApi,
  { readOnly }: { readOnly?: () => boolean } = {}
): ServiceDispatcher =>
  createServiceDispatcher<ReminderApi, ReminderMethod, undefined>({
    methods: REMINDER_METHODS,
    service,
    writes: REMINDER_WRITE_METHODS,
    ...(readOnly === undefined ? {} : { readOnly }),
  });

/**
 * The service as the screens call it in one process (tests, stories, a single-process host):
 * every call goes through the dispatcher and a structured clone, as an IPC round trip does.
 */
const asReminderClient = (
  service: ReminderApi,
  { readOnly }: { readOnly?: () => boolean } = {}
): ReminderClient =>
  createLocalClient<ReminderApi, ReminderMethod>({
    methods: REMINDER_METHODS,
    service,
    writes: REMINDER_WRITE_METHODS,
    errors: REMINDER_ERROR_REVIVERS,
    ...(readOnly === undefined ? {} : { readOnly }),
  });

export type { ReminderClient };
export {
  asReminderClient,
  createReminderClient,
  createReminderDispatcher,
  REMINDER_ERROR_REVIVERS,
  REMINDER_METHODS,
  REMINDER_WRITE_METHODS,
};
