import { isCalendarDate } from "@handijitcom/data";
import { addDays, daysBetween } from "@handijitcom/date";
import { nextOccurrence, previousOccurrence } from "@handijitcom/recurrence";

import type {
  ReminderData,
  ReminderTarget,
  Severity,
} from "../../types/reminder";
import type { ReminderCandidate, RuleView } from "../../types/rule";
import { instantAt } from "../time/time";
import { isReminderTarget } from "../validation/target";
import { graver } from "./severity";

/** The stage key of an overdue date reminder. */
const OVERDUE_STAGE = "overdue";
/** The stage key of a threshold reminder. */
const THRESHOLD_STAGE = "threshold";

/** Where a due day stands today against a rule's offsets. */
type DateStage = {
  /** `d<offset>` or `overdue`. */
  stage: string;
  /** The day the stage began. */
  startDay: string;
  /** Days from today to the due day (negative: overdue). */
  daysLeft: number;
};

/**
 * The stage of a due day today: the smallest offset already reached (`d7` five days before
 * with offsets 30, 7, 1), `overdue` after the day when `overdue`, or null when the day is not
 * yet in any window (or past it without `overdue`). `offsets` sorted from the largest.
 */
const dateStage = (
  dueDay: string,
  today: string,
  offsets: readonly number[],
  overdue: boolean
): DateStage | null => {
  const daysLeft = daysBetween(today, dueDay);
  if (daysLeft < 0) {
    return overdue
      ? { stage: OVERDUE_STAGE, startDay: addDays(dueDay, 1), daysLeft }
      : null;
  }
  const reached = offsets.filter((offset) => daysLeft <= offset);
  const offset = reached.at(-1);
  return offset === undefined
    ? null
    : {
        stage: `d${String(offset)}`,
        startDay: addDays(dueDay, -offset),
        daysLeft,
      };
};

/** A reminder as a rule's evaluation wants it to be now. */
type EvaluatedReminder = {
  key: string;
  title: string;
  detail: string;
  severity: Severity;
  stage: string;
  dueDay: string | null;
  /** When it comes into the inbox (ISO 8601 UTC). */
  fireAt: string;
  /** Its order in a list (ISO 8601 UTC). */
  sortAt: string;
  target: ReminderTarget | null;
  data: ReminderData;
};

/**
 * The instant and the day an evaluation runs at, the user's notification time and the
 * company's time zone, where a due day's stages begin.
 */
type EvaluationClock = {
  now: string;
  today: string;
  notifyTime: string;
  timeZone: string;
};

/**
 * The current occurrence of a recurring rule as a candidate: the next one once its window
 * (the largest offset) has opened, else the last one that passed (overdue) when the rule keeps
 * overdue reminders; none otherwise.
 */
const recurringCandidates = (
  rule: RuleView,
  today: string,
  timeZone: string
): ReminderCandidate[] => {
  const recurrence = rule.recurrence;
  /* v8 ignore next -- defineReminderRules refuses a recurring rule without recurrence */
  if (recurrence === null) return [];
  // ruleView never leaves a recurring rule without offsets ([0] at least).
  const lead = rule.offsets[0] as number;
  const next = nextOccurrence(recurrence, today, { timeZone });
  const occurrence =
    next !== null && daysBetween(today, next.date) <= lead
      ? next
      : rule.overdue
        ? previousOccurrence(recurrence, addDays(today, -1), { timeZone })
        : null;
  return occurrence === null
    ? []
    : [
        {
          key: occurrence.key,
          title: rule.title,
          ...(rule.description === "" ? {} : { detail: rule.description }),
          dueDay: occurrence.date,
        },
      ];
};

const dataOf = (candidate: ReminderCandidate): ReminderData => ({
  ...(candidate.recipient === undefined
    ? {}
    : { recipient: candidate.recipient }),
  ...(candidate.vars === undefined ? {} : { vars: candidate.vars }),
});

const assertCandidate = (
  rule: RuleView,
  candidate: ReminderCandidate,
  seen: Set<string>
): void => {
  const fail = (message: string): never => {
    throw new TypeError(`rule ${rule.id}: ${message}`);
  };
  if (typeof candidate.key !== "string" || candidate.key === "") {
    fail("a candidate needs a non-empty key");
  }
  if (seen.has(candidate.key))
    fail(`two candidates have the key ${candidate.key}`);
  seen.add(candidate.key);
  if (typeof candidate.title !== "string" || candidate.title.trim() === "") {
    fail(`candidate ${candidate.key} needs a title`);
  }
  if (rule.kind !== "threshold" && !isCalendarDate(candidate.dueDay)) {
    fail(
      `candidate ${candidate.key} needs dueDay as YYYY-MM-DD, received ${String(candidate.dueDay)}`
    );
  }
  if (candidate.target !== undefined && !isReminderTarget(candidate.target)) {
    fail(
      `candidate ${candidate.key} needs target as { type: "<package>.<entity>", id }, received ${JSON.stringify(candidate.target)}`
    );
  }
};

/**
 * What a rule's reminders should be now, from its candidates (a recurring rule makes its own).
 * Date and recurring candidates outside every window are left out; a threshold candidate is
 * always in. Throws `TypeError` for a malformed candidate (no key, a repeated key, no title, a
 * date candidate without a valid due day, a target that is not a namespaced reference), so a
 * broken source changes nothing.
 */
const evaluateRule = (
  rule: RuleView,
  candidates: readonly ReminderCandidate[],
  { now, today, notifyTime, timeZone }: EvaluationClock
): EvaluatedReminder[] => {
  const list =
    rule.kind === "recurring"
      ? recurringCandidates(rule, today, timeZone)
      : candidates;
  const seen = new Set<string>();
  const result: EvaluatedReminder[] = [];
  for (const candidate of list) {
    assertCandidate(rule, candidate, seen);
    const base = graver(rule.severity, candidate.severity ?? "info");
    const common = {
      key: candidate.key,
      title: candidate.title.trim(),
      detail: candidate.detail?.trim() ?? "",
      target: candidate.target ?? null,
      data: dataOf(candidate),
    };
    if (rule.kind === "threshold") {
      result.push({
        ...common,
        severity: base,
        stage: THRESHOLD_STAGE,
        dueDay: null,
        fireAt: now,
        sortAt: now,
      });
      continue;
    }
    const dueDay = candidate.dueDay as string;
    const stage = dateStage(dueDay, today, rule.offsets, rule.overdue);
    if (stage === null) continue;
    const severity =
      stage.daysLeft < 0
        ? "critical"
        : stage.daysLeft <= 1
          ? graver(base, "warning")
          : base;
    result.push({
      ...common,
      severity,
      stage: stage.stage,
      dueDay,
      fireAt: instantAt(stage.startDay, notifyTime, timeZone),
      sortAt: instantAt(dueDay, "00:00", timeZone),
    });
  }
  return result;
};

export type { DateStage, EvaluatedReminder, EvaluationClock };
export { dateStage, evaluateRule, OVERDUE_STAGE, THRESHOLD_STAGE };
