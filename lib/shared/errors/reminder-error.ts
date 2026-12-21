import { fillText } from "@handijitcom/app-kit";
import { isServiceError, ServiceError } from "@handijitcom/data";
import type {
  JsonValue,
  ServiceErrorOptions,
  ServiceFailure,
} from "@handijitcom/data";

import type { ReminderTexts } from "../texts/reminder.texts";

/** The data contract's refusal codes the module answers with (ORTAK §10). */
type ReminderErrorCode =
  "INVALID" | "NOT_FOUND" | "WRONG_STATUS" | "BLOCKED" | "CONFLICT";

/** The refusal behind a `ReminderError`, in its `details.reason`: a key of `REMINDER_TEXTS.errors`. */
type ReminderRefusal = keyof ReminderTexts["errors"];

/**
 * A refusal of the module a program can show: `message` is a sentence for the user (Turkish by
 * default, from the program's texts), `code` is the data contract's refusal code (ORTAK §10)
 * and `details.reason` names the refusal (`ReminderRefusal`). `@handijitcom/data`'s
 * `ServiceError`, so the data process's bridge carries it to a screen with its class, code,
 * fields and details. A programmer's mistake is a `TypeError` or a `RangeError` instead.
 */
class ReminderError extends ServiceError<ReminderErrorCode> {
  constructor(
    message: string,
    code: ReminderErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "ReminderError";
  }
}

/** The code each refusal carries (ORTAK §10). */
const REFUSAL_CODES: Readonly<Record<ReminderRefusal, ReminderErrorCode>> =
  Object.freeze({
    notFound: "NOT_FOUND",
    notOwn: "BLOCKED",
    titleRequired: "INVALID",
    dueRequired: "INVALID",
    invalidDate: "INVALID",
    invalidTarget: "INVALID",
    taskNotFound: "NOT_FOUND",
    taskClosed: "WRONG_STATUS",
    invalidKind: "INVALID",
    resultNoteRequired: "INVALID",
    taskAlreadyOpen: "CONFLICT",
    followupNotFound: "NOT_FOUND",
    followupClosed: "WRONG_STATUS",
    followupDayPast: "INVALID",
    followupTrigger: "INVALID",
    followupRuleNotFound: "NOT_FOUND",
    followupRuleName: "INVALID",
    followupNumber: "INVALID",
  });

/** True for a `ReminderError`, also one from another copy of the package or another process. */
const isReminderError = (value: unknown): value is ReminderError =>
  isServiceError(value, "ReminderError");

/**
 * The `ReminderError` of a refusal: its sentence from `texts` (the values filled in), its code,
 * and `details` with `reason` beside the ones given.
 */
const reminderError = (
  texts: ReminderTexts,
  reason: ReminderRefusal,
  {
    values = {},
    details = {},
    ...rest
  }: Omit<ServiceErrorOptions, "details"> & {
    values?: Readonly<Record<string, string | number>>;
    details?: Readonly<Record<string, JsonValue>>;
  } = {}
): ReminderError =>
  new ReminderError(
    fillText(texts.errors[reason], values),
    REFUSAL_CODES[reason],
    { ...rest, details: { ...details, reason } }
  );

/** A `ReminderError` rebuilt from a failure that crossed a process (data's service client). */
const reviveReminderError = (failure: ServiceFailure): ReminderError =>
  new ReminderError(failure.message, failure.code as ReminderErrorCode, {
    fields: failure.fields,
    details: failure.details,
  });

/** The refusal behind a service error: its `details.reason`, else its code (data's). */
const refusalOf = (error: ServiceError): string =>
  typeof error.details.reason === "string" ? error.details.reason : error.code;

export type { ReminderErrorCode, ReminderRefusal };
export {
  isReminderError,
  REFUSAL_CODES,
  refusalOf,
  ReminderError,
  reminderError,
  reviveReminderError,
};
