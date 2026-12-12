import type { CalendarRule } from "@handijitcom/recurrence";

import type { ReminderId } from "./ids";
import type { OutboundRecipient } from "./outbound";

/** How much a reminder matters: `critical` is past due, `warning` is due today or tomorrow. */
type Severity = "info" | "warning" | "critical";

/**
 * Where a reminder is in its life:
 * - `open`: waiting for the user (in the inbox once its `fireAt` has come);
 * - `snoozed`: hidden until `snoozedUntil`, then open again;
 * - `done`: the user handled it;
 * - `resolved`: its condition went away by itself (the lot was sold, the stock was refilled, a
 *   newer occurrence replaced it).
 */
type ReminderStatus = "open" | "snoozed" | "done" | "resolved";

/** What an outbound message for a reminder came to. */
type OutboundStatus = "queued" | "sent" | "skipped" | "failed";

/**
 * The record a reminder or a task is about, as a polymorphic reference (ORTAK §2): `type` is
 * `<short name>.<entity>` (`party.account`, `workorder.work_order`, `stock.lot`), lower-case
 * and at most 64 characters, `id` the record's UUIDv7; anything else is refused where a target
 * comes in.
 */
type ReminderTarget = {
  type: string;
  id: string;
};

/** What a rule's candidate carries along for an outbound message, kept with the reminder. */
type ReminderData = {
  /** Who an outbound message goes to (the program's customer, a supplier). */
  recipient?: OutboundRecipient;
  /** Values for the message template. */
  vars?: Readonly<Record<string, string | number>>;
};

/**
 * One reminder: a row of the inbox. Instants are ISO 8601 UTC texts
 * (`2026-11-12T06:00:00.000Z`), days `YYYY-MM-DD` (ORTAK §5).
 */
type Reminder = {
  id: ReminderId;
  /** The rule that made it; `""` for the user's own reminder. */
  ruleId: string;
  /** Its key within the rule (the candidate's key); for the user's own, its record's id. */
  key: string;
  title: string;
  detail: string;
  /** The user's note. */
  note: string;
  severity: Severity;
  status: ReminderStatus;
  /**
   * The step of a date reminder (`d30`, `d7`, `d0`, `overdue`), `threshold` for a threshold
   * one, `""` for the user's own. A new step notifies again.
   */
  stage: string;
  /** The day it is due (`YYYY-MM-DD`) for a date or recurring rule; null otherwise. */
  dueDay: string | null;
  /** The instant it is due, for the user's own reminder; null otherwise. */
  dueAt: string | null;
  /** When it comes into the inbox and notifies. */
  fireAt: string;
  /** The order within a list: the due instant, else when it appeared. */
  sortAt: string;
  snoozedUntil: string | null;
  /** The stage the desktop notification was shown for on this computer (null: not yet). */
  notifiedStage: string | null;
  notifiedAt: string | null;
  /** The stage an outbound message was handed over for on this computer (null: not yet). */
  outboundStage: string | null;
  outboundStatus: OutboundStatus | null;
  /** Why the outbound message was skipped or failed, in the user's words. */
  outboundError: string | null;
  target: ReminderTarget | null;
  /** The repetition of the user's own reminder (`@handijitcom/recurrence`); null for once. */
  recurrence: CalendarRule | null;
  data: ReminderData;
  createdAt: string;
  updatedAt: string;
  /** When it was done or resolved; null while open or snoozed. */
  closedAt: string | null;
};

/** The inbox lists: due now, planned for later, snoozed, closed (done or resolved), all. */
type ReminderView = "due" | "upcoming" | "snoozed" | "closed" | "all";

/** A page request of the inbox. */
type ReminderQuery = {
  view: ReminderView;
  /** Words to find in the title, the detail and the note (Turkish letters folded). */
  search?: string;
  /** Only this rule's reminders (`""`: only the user's own). */
  ruleId?: string;
  /** Only the reminders about this record (its detail screen's list). */
  target?: ReminderTarget;
  /** At most this many rows (1–500). Default 50. */
  limit?: number;
  /** Rows to skip. Default 0. */
  offset?: number;
};

/** One page of the inbox. */
type ReminderPage = {
  items: Reminder[];
  /** Rows the query matches in all. */
  total: number;
};

/** The numbers for a badge and the panel's tabs. */
type ReminderCounts = {
  /** Open and fired. */
  due: number;
  /** Due and already past their day or instant. */
  overdue: number;
  /** Due and critical. */
  critical: number;
  /** Open, not fired yet. */
  upcoming: number;
  snoozed: number;
};

export type {
  OutboundStatus,
  Reminder,
  ReminderCounts,
  ReminderData,
  ReminderPage,
  ReminderQuery,
  ReminderStatus,
  ReminderTarget,
  ReminderView,
  Severity,
};
