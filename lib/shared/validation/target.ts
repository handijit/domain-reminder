import { isId } from "@handijitcom/data";

import type { ReminderTarget } from "../../types/reminder";

// A polymorphic reference's type is `<short name>.<entity>` (ORTAK §2): `party.account`,
// `workorder.work_order`, `customerapproval.request`, lower-case and at most 64 characters. Its
// id is the record's UUIDv7. The message add-on checks the same pair on a message's party and
// source, so a message the service hands over is one it accepts.
const TARGET_TYPE = /^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/;
const MAX_TARGET_TYPE = 64;

/** Whether `value` is a record type: `<short name>.<entity>`, lower-case, at most 64 characters. */
const isTargetType = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= MAX_TARGET_TYPE &&
  TARGET_TYPE.test(value);

/** Whether `value` is a record reference: a namespaced type (at most 64 characters) and the record's UUIDv7 id. */
const isReminderTarget = (value: unknown): value is ReminderTarget => {
  if (typeof value !== "object" || value === null) return false;
  const { type, id } = value as Record<string, unknown>;
  return isTargetType(type) && isId(id);
};

/** Whether one half of a reference is absent: missing, `null` or blank, as the message add-on reads it. */
const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "");

export { isBlank, isReminderTarget };
