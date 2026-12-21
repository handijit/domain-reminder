import type { Id } from "@handijitcom/data";

import type { ReminderTarget } from "./reminder";

/** The id of a follow-up rule (`reminder_followup_rule`). */
type FollowupRuleId = Id<"reminder.followup_rule">;

/** The id of a follow-up (`reminder_followup`). */
type FollowupId = Id<"reminder.followup">;

/**
 * Where a follow-up stands. `open` (to be called), `retry` (not reached, to be called again) and
 * `contacted` (reached, nothing decided) are the live ones; `booked` (an appointment was given),
 * `dismissed` (the customer does not want it) and `closed` (`FollowupCloseReason`) are finished.
 */
type FollowupStatus =
  "open" | "contacted" | "retry" | "booked" | "dismissed" | "closed";

/** What came of a call. */
type FollowupOutcome = "reached" | "unreachable" | "booked" | "declined";

/**
 * Why a follow-up is `closed`: its reason passed (`resolved`, the scan no longer finds it), its
 * customer is not to be called (`subject`), the last attempt did not reach them (`attempts`), or
 * the user closed it (`manual`). The scan opens the first two again when it finds them again.
 */
type FollowupCloseReason = "resolved" | "subject" | "attempts" | "manual";

/** A rule: which of the engine's triggers it runs, with what values, and how calls are repeated. */
type FollowupRule = {
  id: FollowupRuleId;
  /** The optimistic lock: pass it back to change the rule. */
  version: number;
  /** The key of a rule the program ships (`seed`); null for the user's own. */
  code: string | null;
  name: string;
  /** The id of the engine's trigger; it never changes. */
  trigger: string;
  /** The trigger's own values (a threshold, a selector, steps), read by the trigger alone. */
  params: Readonly<Record<string, unknown>>;
  /** Unanswered calls after which the follow-up closes (1–20). */
  maxAttempts: number;
  /** Days until an unanswered call is repeated (1–365). */
  retryDays: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

/** A new rule. Default: no code, no params, three attempts, a day between them, active. */
type FollowupRuleInput = Pick<FollowupRule, "name" | "trigger"> &
  Partial<
    Pick<
      FollowupRule,
      "code" | "params" | "maxAttempts" | "retryDays" | "isActive"
    >
  >;

/** A rule the program ships: its `code` is what keeps it from being added twice. */
type FollowupRuleSeed = FollowupRuleInput & { code: string };

/** A change to a rule; its trigger and code stay. */
type FollowupRulePatch = Partial<Omit<FollowupRuleInput, "trigger" | "code">>;

/** What a trigger finds: whom to call, because of which record, from which day on. */
type FollowupCandidate = {
  /** The customer (`practice.client`, `party.account`). */
  subject: ReminderTarget;
  /** The source record (the last visit, the package, the plan item). */
  anchor: ReminderTarget;
  /**
   * Tells apart several follow-ups of one rule, customer and source record: a body region, a
   * step's day. Default "" (one follow-up). A day that may move does not belong here: the scan
   * would open a second follow-up instead of moving the first.
   */
  variant?: string;
  /** The day the customer is to be called (`YYYY-MM-DD`). */
  dueOn: string;
  /** What it is about, in words ("Koltuk altı, 4. seans"). */
  detail?: string;
  /** The responsible employee, for a new follow-up. */
  assigneeStaffId?: string | null;
};

/** What a trigger's `find` is given. */
type FollowupFindContext = {
  rule: FollowupRule;
  /** Today in the company's time zone. */
  today: string;
};

/** A trigger the engine registers: the package knows its id only. */
type FollowupTrigger = {
  /** Lower-case letters, digits, `.`, `-`, `_`; at most 64 (`rhythm_late`, `no_visit`). */
  id: string;
  /**
   * The whole current set for a rule: what it no longer returns is closed as `resolved`. Left
   * out for a trigger an event fires (`open`); the scan leaves those follow-ups alone.
   */
  find?: (context: FollowupFindContext) => readonly FollowupCandidate[];
  /** Checks a rule's `params` before it is saved; throws the engine's own refusal. */
  checkParams?: (params: Readonly<Record<string, unknown>>) => void;
};

/** A follow-up: one customer to call for one reason. Days are the company's calendar days. */
type Followup = {
  id: FollowupId;
  version: number;
  /** The rule that opened it; null for one added by hand. */
  ruleId: FollowupRuleId | null;
  trigger: string;
  subject: ReminderTarget;
  /** The source record; null for one added by hand without a record. */
  anchor: ReminderTarget | null;
  variant: string;
  detail: string;
  /** The day it was first due. */
  dueOn: string;
  /** The day to call: `dueOn`, moved by a postponement or an unanswered call. */
  nextOn: string;
  status: FollowupStatus;
  /** How many results were written since it was opened. */
  attempts: number;
  /** The responsible employee (`employee_staff`); null when nobody is. */
  assigneeStaffId: string | null;
  lastOutcome: FollowupOutcome | null;
  lastResultAt: string | null;
  resultNote: string;
  /** The appointment given from it. */
  booking: ReminderTarget | null;
  closeReason: FollowupCloseReason | null;
  /** When it was finished. */
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A follow-up added by hand. */
type FollowupInput = Omit<FollowupCandidate, "anchor" | "variant"> & {
  trigger: string;
  anchor?: ReminderTarget | null;
};

/** The result of a call. */
type FollowupResult = {
  outcome: FollowupOutcome;
  note?: string;
  /**
   * The day to call again, after today, for `reached` and `unreachable`. Default for
   * `unreachable`: the rule's `retryDays` from today.
   */
  nextOn?: string | null;
  /** The appointment of `booked`. */
  booking?: ReminderTarget | null;
};

/** A page request of the follow-ups, the earliest day first. */
type FollowupQuery = {
  /** Default the live ones: `open`, `contacted`, `retry`. */
  statuses?: readonly FollowupStatus[];
  triggers?: readonly string[];
  ruleId?: FollowupRuleId;
  subject?: ReminderTarget;
  anchor?: ReminderTarget;
  /** Only this employee's; `null`: only the unassigned ones. */
  assigneeStaffId?: string | null;
  /** Only the ones to call on or before this day (`YYYY-MM-DD`). */
  until?: string;
  /** At most this many rows (1–500). Default 50. */
  limit?: number;
  /** Rows to skip. Default 0. */
  offset?: number;
};

type FollowupPage = { items: Followup[]; total: number };

/** What a scan did. */
type FollowupScanReport = {
  added: number;
  /** Closed ones found again. */
  reopened: number;
  closed: number;
  /** The rules whose trigger threw or is not registered; their follow-ups stay as they were. */
  failed: { ruleId: FollowupRuleId; error: unknown }[];
};

export type {
  Followup,
  FollowupCandidate,
  FollowupCloseReason,
  FollowupFindContext,
  FollowupId,
  FollowupInput,
  FollowupOutcome,
  FollowupPage,
  FollowupQuery,
  FollowupResult,
  FollowupRule,
  FollowupRuleId,
  FollowupRuleInput,
  FollowupRulePatch,
  FollowupRuleSeed,
  FollowupScanReport,
  FollowupStatus,
  FollowupTrigger,
};
