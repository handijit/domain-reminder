import {
  DEFAULT_TIME_ZONE,
  fillText,
  mergeTexts,
  todayIso,
} from "@handijitcom/app-kit";
import { isCalendarDate } from "@handijitcom/data";
import type { Row } from "@handijitcom/data";
import { createStore, purgeRecord } from "@handijitcom/data/sqlite";
import type { DataContext, SqlValue } from "@handijitcom/data/sqlite";
import { addDays } from "@handijitcom/date";
import {
  FOLLOWUP_LIVE_STATUSES,
  isReminderTarget,
  REMINDER_TEXTS,
  reminderError,
} from "@handijitcom/domain-reminder";
import type {
  Followup,
  FollowupCandidate,
  FollowupCloseReason,
  FollowupId,
  FollowupInput,
  FollowupPage,
  FollowupQuery,
  FollowupResult,
  FollowupRule,
  FollowupRuleId,
  FollowupRuleInput,
  FollowupRulePatch,
  FollowupRuleSeed,
  FollowupScanReport,
  FollowupTrigger,
  ReminderError,
  ReminderRefusal,
  ReminderTarget,
  ReminderTextOverrides,
  TaskKindDefinition,
} from "@handijitcom/domain-reminder";

import { createReminderMerge } from "./subject-merge";
import { REMINDER_TABLES } from "./tables";

/** What `createFollowupService` takes. */
type FollowupServiceOptions = {
  /** The engine's `@handijitcom/data` context; `migrateReminderSchema` must have run. */
  context: DataContext;
  /** The engine's triggers. */
  triggers: readonly FollowupTrigger[];
  /**
   * Whether a customer may be called: false for one who is deleted, passive or withdrew their
   * consent. No follow-up is opened for them and the scan closes their live ones. Default:
   * everyone.
   */
  isSubjectActive?: (subject: ReminderTarget) => boolean;
  /**
   * The engine's task types, as for `createTaskService`: `moveSubject` keeps one open task of a
   * `singleOpen` type per record. Default none.
   */
  taskKinds?: readonly TaskKindDefinition[];
  /** The company's time zone, for "today". Default `Europe/Istanbul`. */
  timeZone?: string;
  /** The program's words over `REMINDER_TEXTS`. */
  texts?: ReminderTextOverrides;
};

/** The rules of the follow-ups. */
type FollowupRules = {
  /** Every live rule by name. */
  list: () => FollowupRule[];
  get: (id: FollowupRuleId) => FollowupRule;
  add: (input: FollowupRuleInput) => FollowupRule;
  update: (
    id: FollowupRuleId,
    version: number,
    patch: FollowupRulePatch
  ) => FollowupRule;
  /** Deletes a rule (soft); its follow-ups stay, the next scan closes the live ones it found. */
  remove: (id: FollowupRuleId, version: number) => void;
  /**
   * Adds the program's rules whose `code` the file has never had: a rule the user changed or
   * deleted stays so. Answers how many it added.
   */
  seed: (rules: readonly FollowupRuleSeed[]) => number;
};

/**
 * The follow-ups of an engine (whom to call again, why and when), answered synchronously inside
 * the engine's own transaction. A write takes the version it read (data's `VERSION_CONFLICT`).
 */
type FollowupService = {
  rules: FollowupRules;
  /**
   * Runs every rule whose trigger has a `find`: opens what is new, moves the day of the untouched
   * ones, closes what is no longer found and what belongs to a customer not to be called, and
   * opens those again when they are found again. A rule that is off or deleted finds nothing.
   * Running it again changes nothing.
   */
  scan: () => FollowupScanReport;
  /**
   * Opens one follow-up of a rule from an event. The rule's follow-up for the same customer,
   * source record and variant is answered instead when there is one; null when the rule is off
   * or the customer is not to be called.
   */
  open: (
    ruleId: FollowupRuleId,
    candidate: FollowupCandidate
  ) => Followup | null;
  /** Adds one by hand. */
  add: (input: FollowupInput) => Followup;
  get: (id: FollowupId) => Followup;
  list: (query?: FollowupQuery) => FollowupPage;
  /** Writes what came of a call. */
  result: (id: FollowupId, version: number, result: FollowupResult) => Followup;
  /** Puts a live one off to a day after today. */
  postpone: (id: FollowupId, version: number, until: string) => Followup;
  /** Gives a live one to an employee, or to nobody. */
  assign: (id: FollowupId, version: number, staffId: string | null) => Followup;
  close: (id: FollowupId, version: number, note?: string) => Followup;
  /** Puts a finished one back on today's list, its attempts counted from zero. */
  reopen: (id: FollowupId, version: number) => Followup;
  /** Closes every live one of a customer (deleted, consent withdrawn); answers how many. */
  closeSubject: (subject: ReminderTarget) => number;
  /**
   * Moves everything this package keeps about a merged record to the one that stays: the
   * follow-ups (as the customer and as the source record), the tasks, the own reminders, and the
   * decisions and inbox rows of the reminders whose key names it. The one call an engine makes
   * from domain-party's `onAccountMerge` or `onContactMerge`.
   *
   * Where both had the same one: of two follow-ups a finished one stays, else the one worked on
   * last; of two open
   * tasks of a `singleOpen` type one is cancelled; a reminder done or snoozed on either side
   * stays so. Answers how many rows moved and how many met one that was there.
   */
  moveSubject: (
    type: string,
    fromId: string,
    toId: string,
    reason?: string | null
  ) => { moved: number; merged: number };
  /** Removes a customer's follow-ups and their journal values for good (KVKK disposal). */
  purgeSubject: (subject: ReminderTarget, reason?: string | null) => number;
};

type RuleRow = Row & {
  id: FollowupRuleId;
  version: number;
  code: string | null;
  name: string;
  trigger_code: string;
  params: string;
  max_attempts: number;
  retry_days: number;
  is_active: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

type FollowupRow = Row & {
  id: FollowupId;
  version: number;
  rule_id: FollowupRuleId | null;
  trigger_code: string;
  subject_type: string;
  subject_id: string;
  anchor_type: string | null;
  anchor_id: string | null;
  variant: string;
  detail: string;
  due_on: string;
  next_on: string;
  status: Followup["status"];
  attempts: number;
  assignee_staff_id: string | null;
  last_outcome: Followup["lastOutcome"];
  last_result_at: string | null;
  result_note: string;
  booking_type: string | null;
  booking_id: string | null;
  close_reason: FollowupCloseReason | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

const TRIGGER_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_TEXT = 2000;
const DEFAULT_ATTEMPTS = 3;
const DEFAULT_RETRY_DAYS = 1;
const LIVE = `status IN (${FOLLOWUP_LIVE_STATUSES.map((status) => `'${status}'`).join(", ")})`;
const OUTCOMES = new Set<FollowupResult["outcome"]>([
  "reached",
  "unreachable",
  "booked",
  "declined",
]);
/** The reasons the scan itself closes for, and so may take back. */
const TAKEN_BACK = new Set<FollowupCloseReason | null>(["resolved", "subject"]);

const textOf = (value: string | undefined): string =>
  (value ?? "").trim().slice(0, MAX_TEXT);

const targetOf = (
  type: string | null,
  id: string | null
): ReminderTarget | null =>
  type === null || id === null ? null : { type, id };

const fromRule = (row: RuleRow): FollowupRule => ({
  id: row.id,
  version: row.version,
  code: row.code,
  name: row.name,
  trigger: row.trigger_code,
  params: JSON.parse(row.params) as FollowupRule["params"],
  maxAttempts: row.max_attempts,
  retryDays: row.retry_days,
  isActive: row.is_active === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const fromFollowup = (row: FollowupRow): Followup => ({
  id: row.id,
  version: row.version,
  ruleId: row.rule_id,
  trigger: row.trigger_code,
  subject: { type: row.subject_type, id: row.subject_id },
  anchor: targetOf(row.anchor_type, row.anchor_id),
  variant: row.variant,
  detail: row.detail,
  dueOn: row.due_on,
  nextOn: row.next_on,
  status: row.status,
  attempts: row.attempts,
  assigneeStaffId: row.assignee_staff_id,
  lastOutcome: row.last_outcome,
  lastResultAt: row.last_result_at,
  resultNote: row.result_note,
  booking: targetOf(row.booking_type, row.booking_id),
  closeReason: row.close_reason,
  closedAt: row.closed_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const isLive = (row: FollowupRow): boolean =>
  FOLLOWUP_LIVE_STATUSES.includes(row.status);

/**
 * Which of two rows a merge keeps, the greater: one the user finished (booked, declined, closed
 * by hand), so that nobody is called again; then the one worked on last; then one put off.
 */
const weightOf = (row: FollowupRow): string => {
  const isFinished =
    row.status === "booked" ||
    row.status === "dismissed" ||
    row.close_reason === "manual";
  // Joined by a space, which sorts before every digit: an empty part is the least.
  return [
    isFinished ? "1" : "0",
    row.last_result_at ?? "",
    row.next_on > row.due_on ? row.next_on : "",
  ].join(" ");
};

/** The key that is one per live row of a rule: its unique index, as a condition. */
const KEY_SQL =
  "rule_id = ? AND subject_type = ? AND subject_id = ? AND anchor_type = ? AND anchor_id = ? AND variant = ?";

const pageNumber = (
  name: string,
  value: number,
  min: number,
  max: number
): number => {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new RangeError(
      `followups.list: ${name} must be an integer from ${String(min)} to ${String(max)}, received ${String(value)}`
    );
  return value;
};

/** The query as a condition over `reminder_followup`. */
const filterOf = ({
  statuses = FOLLOWUP_LIVE_STATUSES,
  triggers,
  ruleId,
  subject,
  anchor,
  assigneeStaffId,
  until,
}: FollowupQuery): { where: string; params: SqlValue[] } => {
  const clauses: string[] = [];
  const params: SqlValue[] = [];
  const add = (clause: string, ...values: SqlValue[]): void => {
    clauses.push(clause);
    params.push(...values);
  };
  const addIn = (column: string, values: readonly string[]): void => {
    add(`${column} IN (${values.map(() => "?").join(", ")})`, ...values);
  };
  addIn("status", statuses);
  if (triggers !== undefined) addIn("trigger_code", triggers);
  if (ruleId !== undefined) add("rule_id = ?", ruleId);
  if (subject !== undefined)
    add("subject_type = ? AND subject_id = ?", subject.type, subject.id);
  if (anchor !== undefined)
    add("anchor_type = ? AND anchor_id = ?", anchor.type, anchor.id);
  if (assigneeStaffId === null) add("assignee_staff_id IS NULL");
  else if (assigneeStaffId !== undefined)
    add("assignee_staff_id = ?", assigneeStaffId);
  if (until !== undefined) add("next_on <= ?", until);
  return { where: clauses.join(" AND "), params };
};

/**
 * The follow-up service over the engine's data context: the rules, the scan of the engine's
 * triggers, the results of the calls and the customer's merge, deletion and disposal. It sends
 * nothing: the engine opens its ready text from the row. Throws `RangeError` for a malformed or
 * repeated trigger.
 */
const createFollowupService = ({
  context,
  triggers,
  isSubjectActive = () => true,
  taskKinds = [],
  timeZone = DEFAULT_TIME_ZONE,
  texts: overrides,
}: FollowupServiceOptions): FollowupService => {
  const { db, transaction } = context;
  const texts = mergeTexts(REMINDER_TEXTS, overrides);
  const ruleStore = createStore<RuleRow>(context, REMINDER_TABLES.followupRule);
  const store = createStore<FollowupRow>(context, REMINDER_TABLES.followup);

  const mergeReminders = createReminderMerge({ context, taskKinds, texts });

  const known = new Map<string, FollowupTrigger>();
  for (const trigger of triggers) {
    if (!TRIGGER_ID.test(trigger.id))
      throw new RangeError(
        `createFollowupService: a trigger id must be lower-case letters, digits, ".", "-" and "_" (at most 64), received ${JSON.stringify(trigger.id)}`
      );
    if (known.has(trigger.id))
      throw new RangeError(
        `createFollowupService: two triggers have the id ${trigger.id}`
      );
    known.set(trigger.id, trigger);
  }

  const today = (): string => todayIso(context.now(), timeZone);

  const refuse = (
    reason: ReminderRefusal,
    field?: string,
    values: Readonly<Record<string, number>> = {}
  ): ReminderError =>
    reminderError(texts, reason, {
      values,
      ...(field === undefined
        ? {}
        : {
            fields: [
              { field, message: fillText(texts.errors[reason], values) },
            ],
          }),
    });

  // --- Rules

  const requireRule = (id: FollowupRuleId): RuleRow => {
    const row = ruleStore.get(id);
    if (row === undefined) throw refuse("followupRuleNotFound");
    return row;
  };

  const requireTrigger = (id: string): FollowupTrigger => {
    const trigger = known.get(id);
    if (trigger === undefined) throw refuse("followupTrigger", "trigger");
    return trigger;
  };

  /** The columns of a rule's given fields, checked. */
  const ruleColumns = (
    trigger: string,
    { name, params, maxAttempts, retryDays, isActive }: FollowupRulePatch
  ): Record<string, unknown> => {
    const columns: Record<string, unknown> = {};
    if (name !== undefined) {
      columns.name = textOf(name);
      if (columns.name === "") throw refuse("followupRuleName", "name");
    }
    if (params !== undefined) {
      requireTrigger(trigger).checkParams?.(params);
      columns.params = params;
    }
    for (const [field, column, value, max] of [
      ["maxAttempts", "max_attempts", maxAttempts, 20],
      ["retryDays", "retry_days", retryDays, 365],
    ] as const) {
      if (value === undefined) continue;
      if (!Number.isInteger(value) || value < 1 || value > max)
        throw refuse("followupNumber", field, { max });
      columns[column] = value;
    }
    if (isActive !== undefined) columns.is_active = isActive;
    return columns;
  };

  const addRule = ({
    code = null,
    trigger,
    name,
    params = {},
    maxAttempts = DEFAULT_ATTEMPTS,
    retryDays = DEFAULT_RETRY_DAYS,
    isActive = true,
  }: FollowupRuleInput): FollowupRule => {
    requireTrigger(trigger);
    return fromRule(
      ruleStore.insert({
        code,
        trigger_code: trigger,
        ...ruleColumns(trigger, {
          name,
          params,
          maxAttempts,
          retryDays,
          isActive,
        }),
      })
    );
  };

  const rules: FollowupRules = {
    list: () => ruleStore.list({ orderBy: "name, id" }).map(fromRule),
    get: (id) => fromRule(requireRule(id)),
    add: addRule,
    update: (id, version, patch) =>
      fromRule(
        ruleStore.update(
          id,
          version,
          ruleColumns(requireRule(id).trigger_code, patch)
        )
      ),
    remove: (id, version) => {
      requireRule(id);
      ruleStore.remove(id, version);
    },
    seed: (seeds) =>
      transaction(() => {
        const fresh = seeds.filter(
          ({ code }) =>
            ruleStore.count({
              where: "code = ?",
              params: [code],
              deleted: "include",
            }) === 0
        );
        fresh.forEach(addRule);
        return fresh.length;
      }),
  };

  // --- Follow-ups

  const requireRow = (id: FollowupId): FollowupRow => {
    const row = store.get(id);
    if (row === undefined) throw refuse("followupNotFound");
    return row;
  };

  const requireLive = (id: FollowupId): FollowupRow => {
    const row = requireRow(id);
    if (!isLive(row)) throw refuse("followupClosed");
    return row;
  };

  const requireTarget = (target: ReminderTarget): ReminderTarget => {
    if (!isReminderTarget(target)) throw refuse("invalidTarget");
    return target;
  };

  const requireDay = (day: string, field: string): string => {
    if (!isCalendarDate(day)) throw refuse("invalidDate", field);
    return day;
  };

  const requireLaterDay = (day: string, field: string): string => {
    if (requireDay(day, field) <= today())
      throw refuse("followupDayPast", field);
    return day;
  };

  const finish = (
    status: "booked" | "dismissed" | "closed",
    closeReason: FollowupCloseReason | null = null
  ): Record<string, unknown> => ({
    status,
    close_reason: closeReason,
    closed_at: context.now(),
  });

  const closeRow = (row: FollowupRow, reason: FollowupCloseReason): void => {
    store.update(row.id, row.version, finish("closed", reason));
  };

  const insertRow = (
    ruleId: FollowupRuleId | null,
    trigger: string,
    {
      subject,
      anchor = null,
      variant = "",
      dueOn,
      detail,
      assigneeStaffId = null,
    }: Omit<FollowupCandidate, "anchor"> & { anchor?: ReminderTarget | null }
  ): FollowupRow =>
    store.insert({
      rule_id: ruleId,
      trigger_code: trigger,
      subject_type: requireTarget(subject).type,
      subject_id: subject.id,
      anchor_type: anchor === null ? null : requireTarget(anchor).type,
      anchor_id: anchor?.id ?? null,
      variant,
      detail: textOf(detail),
      due_on: requireDay(dueOn, "dueOn"),
      next_on: dueOn,
      status: "open",
      attempts: 0,
      assignee_staff_id: assigneeStaffId,
      last_outcome: null,
      last_result_at: null,
      result_note: "",
      booking_type: null,
      booking_id: null,
      close_reason: null,
      closed_at: null,
    });

  /** The rule's follow-up for a candidate: opened, opened again, brought up to date or as it is. */
  const put = (
    rule: FollowupRule,
    candidate: FollowupCandidate
  ): { row: FollowupRow; change: "added" | "reopened" | null } => {
    const { subject, anchor, variant = "", dueOn } = candidate;
    const [row] = store.list({
      where: KEY_SQL,
      params: [
        rule.id,
        subject.type,
        subject.id,
        anchor.type,
        anchor.id,
        variant,
      ],
    });
    if (row === undefined)
      return {
        row: insertRow(rule.id, rule.trigger, candidate),
        change: "added",
      };
    const day = {
      due_on: requireDay(dueOn, "dueOn"),
      next_on: dueOn,
    };
    const detail = textOf(candidate.detail);
    if (isLive(row)) {
      const isUntouched = row.attempts === 0 && row.next_on === row.due_on;
      return {
        row: store.update(row.id, row.version, {
          detail,
          ...(isUntouched ? day : {}),
        }),
        change: null,
      };
    }
    if (!TAKEN_BACK.has(row.close_reason)) return { row, change: null };
    return {
      row: store.update(row.id, row.version, {
        detail,
        ...day,
        status: "open",
        close_reason: null,
        closed_at: null,
      }),
      change: "reopened",
    };
  };

  /** Runs one rule over the whole set its trigger finds. */
  const scanRule = (
    rule: FollowupRule,
    find: NonNullable<FollowupTrigger["find"]>,
    isOn: boolean,
    isCallable: (subject: ReminderTarget) => boolean
  ): Pick<FollowupScanReport, "added" | "reopened" | "closed"> => {
    const report = { added: 0, reopened: 0, closed: 0 };
    const found = new Set<FollowupId>();
    const candidates = isOn ? find({ rule, today: today() }) : [];
    for (const candidate of candidates) {
      if (!isCallable(candidate.subject)) continue;
      const { row, change } = put(rule, candidate);
      found.add(row.id);
      if (change !== null) report[change] += 1;
    }
    for (const row of store.list({
      where: `rule_id = ? AND ${LIVE}`,
      params: [rule.id],
    })) {
      if (found.has(row.id)) continue;
      closeRow(row, "resolved");
      report.closed += 1;
    }
    return report;
  };

  const closeSubject = ({ type, id }: ReminderTarget): number =>
    transaction(() => {
      const rows = store.list({
        where: `subject_type = ? AND subject_id = ? AND ${LIVE}`,
        params: [type, id],
      });
      for (const row of rows) closeRow(row, "subject");
      return rows.length;
    });

  const scan = (): FollowupScanReport =>
    transaction(() => {
      const report: FollowupScanReport = {
        added: 0,
        reopened: 0,
        closed: 0,
        failed: [],
      };
      const answers = new Map<string, boolean>();
      const isCallable = (subject: ReminderTarget): boolean => {
        const key = `${subject.type}:${subject.id}`;
        const answer = answers.get(key) ?? isSubjectActive(subject);
        answers.set(key, answer);
        return answer;
      };
      const subjects = db
        .prepare(
          `SELECT DISTINCT subject_type AS type, subject_id AS id FROM reminder_followup
           WHERE deleted_at IS NULL AND ${LIVE}`
        )
        .all() as ReminderTarget[];
      for (const subject of subjects)
        if (!isCallable(subject)) report.closed += closeSubject(subject);
      for (const row of ruleStore.list({ deleted: "include" })) {
        const rule = fromRule(row);
        const isOn = rule.isActive && row.deleted_at === null;
        const trigger = known.get(rule.trigger);
        if (trigger === undefined) {
          if (isOn)
            report.failed.push({
              ruleId: rule.id,
              error: new RangeError(
                `followups.scan: no trigger is registered as ${rule.trigger}`
              ),
            });
          continue;
        }
        const { find } = trigger;
        if (find === undefined) continue;
        try {
          const done = transaction(() =>
            scanRule(rule, find, isOn, isCallable)
          );
          report.added += done.added;
          report.reopened += done.reopened;
          report.closed += done.closed;
        } catch (error) {
          // One rule's failure rolls back that rule alone; the caller reports it.
          report.failed.push({ ruleId: rule.id, error });
        }
      }
      return report;
    });

  const result = (
    id: FollowupId,
    version: number,
    { outcome, note, nextOn = null, booking = null }: FollowupResult
  ): Followup => {
    if (!OUTCOMES.has(outcome))
      throw new RangeError(
        `followups.result: the outcome must be reached, unreachable, booked or declined, received ${String(outcome)}`
      );
    const row = requireLive(id);
    const attempts = row.attempts + 1;
    const again =
      nextOn === null ? null : { next_on: requireLaterDay(nextOn, "nextOn") };
    const outcomeColumns = (): Record<string, unknown> => {
      if (outcome === "booked")
        return {
          ...finish("booked"),
          booking_type: booking === null ? null : requireTarget(booking).type,
          booking_id: booking?.id ?? null,
        };
      if (outcome === "declined") return finish("dismissed");
      if (outcome === "reached") return { status: "contacted", ...again };
      // A deleted rule still says how often its follow-ups are called.
      const rule =
        row.rule_id === null
          ? undefined
          : ruleStore.get(row.rule_id, { deleted: true });
      if (attempts >= (rule?.max_attempts ?? DEFAULT_ATTEMPTS))
        return finish("closed", "attempts");
      return {
        status: "retry",
        next_on: addDays(today(), rule?.retry_days ?? DEFAULT_RETRY_DAYS),
        ...again,
      };
    };
    return fromFollowup(
      store.update(id, version, {
        attempts,
        last_outcome: outcome,
        last_result_at: context.now(),
        result_note: textOf(note),
        ...outcomeColumns(),
      })
    );
  };

  const moveSubject: FollowupService["moveSubject"] = (
    type,
    fromId,
    toId,
    reason = null
  ) =>
    transaction(() => {
      if (fromId === toId)
        throw new TypeError(
          "followups.moveSubject: a record cannot be moved to itself"
        );
      const report = mergeReminders(type, fromId, toId, reason);
      for (const row of store.list({
        where:
          "(subject_type = ? AND subject_id = ?) OR (anchor_type = ? AND anchor_id = ?)",
        params: [type, fromId, type, fromId],
        deleted: "include",
      })) {
        const changes: Record<string, [string, string]> = {};
        if (row.subject_type === type && row.subject_id === fromId)
          changes.subject_id = [fromId, toId];
        if (row.anchor_type === type && row.anchor_id === fromId)
          changes.anchor_id = [fromId, toId];
        const [same] =
          row.deleted_at !== null || row.rule_id === null
            ? []
            : store.list({
                where: KEY_SQL,
                params: [
                  row.rule_id,
                  row.subject_type,
                  changes.subject_id?.[1] ?? row.subject_id,
                  row.anchor_type,
                  changes.anchor_id?.[1] ?? row.anchor_id,
                  row.variant,
                ],
              });
        if (same !== undefined) {
          const goes = weightOf(row) > weightOf(same) ? same : row;
          store.remove(goes.id, goes.version, { reason });
          report.merged += 1;
        }
        // The bond moves without a new version, as data's `mergeRecords` moves a reference.
        for (const [column, [, to]] of Object.entries(changes))
          db.prepare(
            `UPDATE reminder_followup SET ${column} = ? WHERE id = ?`
          ).run(to, row.id);
        context.journal.append({
          table: REMINDER_TABLES.followup.name,
          rowId: row.id,
          op: "update",
          version: null,
          changes,
          reason,
        });
        report.moved += 1;
      }
      return report;
    });

  return {
    rules,
    scan,
    open: (ruleId, candidate) => {
      const rule = fromRule(requireRule(ruleId));
      if (!rule.isActive || !isSubjectActive(candidate.subject)) return null;
      return fromFollowup(put(rule, candidate).row);
    },
    add: ({ trigger, ...input }) => {
      requireTrigger(trigger);
      return fromFollowup(insertRow(null, trigger, input));
    },
    get: (id) => fromFollowup(requireRow(id)),
    list: (query = {}) => {
      const { where, params } = filterOf(query);
      return {
        items: store
          .list({
            where,
            params,
            orderBy: "next_on, id",
            limit: pageNumber("limit", query.limit ?? 50, 1, 500),
            offset: pageNumber(
              "offset",
              query.offset ?? 0,
              0,
              Number.MAX_SAFE_INTEGER
            ),
          })
          .map(fromFollowup),
        total: store.count({ where, params }),
      };
    },
    result,
    postpone: (id, version, until) => {
      requireLive(id);
      return fromFollowup(
        store.update(id, version, { next_on: requireLaterDay(until, "until") })
      );
    },
    assign: (id, version, staffId) => {
      requireLive(id);
      return fromFollowup(
        store.update(id, version, { assignee_staff_id: staffId })
      );
    },
    close: (id, version, note) => {
      const row = requireLive(id);
      return fromFollowup(
        store.update(id, version, {
          ...finish("closed", "manual"),
          result_note: note === undefined ? row.result_note : textOf(note),
        })
      );
    },
    reopen: (id, version) => {
      const row = requireRow(id);
      if (isLive(row)) return fromFollowup(row);
      return fromFollowup(
        store.update(id, version, {
          status: "open",
          attempts: 0,
          next_on: today(),
          booking_type: null,
          booking_id: null,
          close_reason: null,
          closed_at: null,
        })
      );
    },
    closeSubject,
    moveSubject,
    purgeSubject: ({ type, id }, reason = null) =>
      transaction(() => {
        const rows = store.list({
          where: "subject_type = ? AND subject_id = ?",
          params: [type, id],
          deleted: "include",
        });
        for (const row of rows)
          purgeRecord(context, {
            table: REMINDER_TABLES.followup,
            id: row.id,
            reason,
          });
        return rows.length;
      }),
  };
};

export type { FollowupRules, FollowupService, FollowupServiceOptions };
export { createFollowupService };
