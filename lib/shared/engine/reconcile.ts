import type { ReminderId } from "../../types/ids";
import type { Reminder, ReminderStatus } from "../../types/reminder";
import type { RuleView } from "../../types/rule";
import type {
  DecisionWrite,
  ManualReminder,
  NewReminder,
  ReminderDecision,
  ReminderPatch,
} from "../../types/store";
import type { EvaluatedReminder } from "./evaluate";

/** The inbox writes and the decision writes that bring a rule's reminders up to date. */
type Reconciliation = {
  inserts: NewReminder[];
  updates: { id: ReminderId; patch: ReminderPatch }[];
  decisions: DecisionWrite[];
};

/** The status fields the user's decision (or own reminder) gives an inbox row. */
type DecidedStatus = {
  status: Exclude<ReminderStatus, "resolved">;
  snoozedUntil: string | null;
  closedAt: string | null;
};

/**
 * The stage of a silencing decision whose record was merged into another: it holds for whatever
 * day and stage the next evaluation finds, which then settles it there.
 */
const MERGED_STAGE = "merged";

const OPEN: DecidedStatus = {
  status: "open",
  snoozedUntil: null,
  closedAt: null,
};

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The status a decision gives a reminder now: a status holds for the due day it was decided
 * on (a date reminder whose day moved starts over), a snooze also for its stage and only until
 * its time (a new stage or the time wakes it), `done` holds across stages. One left by a merge
 * (`MERGED_STAGE`) holds for any day and stage.
 */
const decidedStatus = (
  decision: ReminderDecision | undefined,
  item: { dueDay: string | null; stage: string },
  kind: RuleView["kind"],
  now: string
): DecidedStatus => {
  if (decision === undefined) return OPEN;
  const isMerged = decision.stage === MERGED_STAGE;
  if (!isMerged && kind !== "threshold" && decision.dueDay !== item.dueDay)
    return OPEN;
  if (decision.status === "done") {
    return { status: "done", snoozedUntil: null, closedAt: decision.closedAt };
  }
  if (
    decision.status === "snoozed" &&
    decision.snoozedUntil !== null &&
    decision.snoozedUntil > now &&
    (isMerged || decision.stage === item.stage)
  ) {
    return {
      status: "snoozed",
      snoozedUntil: decision.snoozedUntil,
      closedAt: null,
    };
  }
  return OPEN;
};

/** The fields an evaluation may change without starting the reminder over. */
const contentPatch = (
  existing: Reminder,
  wanted: EvaluatedReminder
): ReminderPatch => {
  const patch: ReminderPatch = {};
  if (existing.title !== wanted.title) patch.title = wanted.title;
  if (existing.detail !== wanted.detail) patch.detail = wanted.detail;
  if (existing.severity !== wanted.severity) patch.severity = wanted.severity;
  if (!same(existing.target, wanted.target)) patch.target = wanted.target;
  return patch;
};

/** Everything an evaluation sets when a reminder starts (again) from the beginning. */
const freshFields = (
  wanted: EvaluatedReminder,
  decided: DecidedStatus,
  note: string,
  now: string
): Omit<NewReminder, "id" | "ruleId" | "key" | "createdAt"> => ({
  title: wanted.title,
  detail: wanted.detail,
  note,
  severity: wanted.severity,
  ...decided,
  stage: wanted.stage,
  dueDay: wanted.dueDay,
  dueAt: null,
  fireAt: wanted.fireAt,
  sortAt: wanted.sortAt,
  notifiedStage: null,
  notifiedAt: null,
  target: wanted.target,
  recurrence: null,
  updatedAt: now,
});

/** A decision put back to open, its note kept. */
const reopened = (decision: ReminderDecision): DecisionWrite => ({
  ruleId: decision.ruleId,
  key: decision.key,
  dueDay: decision.dueDay,
  stage: decision.stage,
  status: "open",
  snoozedUntil: null,
  note: decision.note,
  closedAt: null,
});

/**
 * The writes that bring a rule's inbox rows to what its evaluation wants, with the user's
 * decisions applied:
 * - a new candidate is inserted, with the status its decision gives (open without one);
 * - a resolved reminder whose candidate is back, or a date reminder whose due day moved,
 *   starts over (not yet notified);
 * - a done reminder keeps its status (its text follows the candidate);
 * - a reminder that reaches a new stage moves to it and is notified again; a snoozed one wakes;
 * - a decision made on another computer (done, snoozed, reopened, a note) reaches the row;
 * - an open or snoozed reminder whose candidate is gone is resolved, and so is a done threshold
 *   reminder, so that the next time the limit is crossed it opens again: its decision goes back
 *   to open (the note stays);
 * - a decision left by a merge settles on the day found, or goes back to open when nothing is.
 */
const reconcileRule = (
  rule: RuleView,
  existing: readonly Reminder[],
  wanted: readonly EvaluatedReminder[],
  decisions: readonly ReminderDecision[],
  now: string,
  newId: () => ReminderId
): Reconciliation => {
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const decisionOf = new Map(decisions.map((row) => [row.key, row]));
  const result: Reconciliation = { inserts: [], updates: [], decisions: [] };
  const kept = new Set<string>();

  for (const item of wanted) {
    kept.add(item.key);
    const row = byKey.get(item.key);
    const decision = decisionOf.get(item.key);
    const decided = decidedStatus(decision, item, rule.kind, now);
    const note = decision?.note ?? "";
    if (decision?.stage === MERGED_STAGE) {
      result.decisions.push({
        ruleId: rule.id,
        key: item.key,
        dueDay: item.dueDay,
        stage: item.stage,
        note,
        ...decided,
      });
    }
    if (row === undefined) {
      result.inserts.push({
        ...freshFields(item, decided, note, now),
        id: newId(),
        ruleId: rule.id,
        key: item.key,
        createdAt: now,
      });
      continue;
    }
    if (
      row.status === "resolved" ||
      (rule.kind !== "threshold" && row.dueDay !== item.dueDay)
    ) {
      result.updates.push({
        id: row.id,
        patch: freshFields(item, decided, note, now),
      });
      continue;
    }
    const patch = contentPatch(row, item);
    if (row.note !== note) patch.note = note;
    if (decided.status !== "done" && row.stage !== item.stage) {
      patch.stage = item.stage;
      patch.fireAt = item.fireAt;
    }
    if (
      row.status !== decided.status ||
      row.snoozedUntil !== decided.snoozedUntil
    ) {
      Object.assign(patch, decided);
    }
    if (Object.keys(patch).length > 0) {
      result.updates.push({ id: row.id, patch: { ...patch, updatedAt: now } });
    }
  }

  for (const row of existing) {
    if (kept.has(row.key)) continue;
    const resolves =
      row.status === "open" ||
      row.status === "snoozed" ||
      (row.status === "done" && rule.kind === "threshold");
    if (!resolves) continue;
    result.updates.push({
      id: row.id,
      patch:
        row.status === "done"
          ? { status: "resolved", updatedAt: now }
          : {
              status: "resolved",
              snoozedUntil: null,
              closedAt: now,
              updatedAt: now,
            },
    });
    const decision = decisionOf.get(row.key);
    if (decision !== undefined && decision.status !== "open") {
      result.decisions.push(reopened(decision));
      decisionOf.delete(row.key);
    }
  }
  for (const decision of decisionOf.values()) {
    if (
      rule.enabled &&
      decision.stage === MERGED_STAGE &&
      !kept.has(decision.key)
    )
      result.decisions.push(reopened(decision));
  }
  return result;
};

/** The status an own reminder has now: a snooze whose time has come is open again. */
const manualStatus = (manual: ManualReminder, now: string): DecidedStatus =>
  manual.status === "done"
    ? { status: "done", snoozedUntil: null, closedAt: manual.closedAt }
    : manual.status === "snoozed" &&
        manual.snoozedUntil !== null &&
        manual.snoozedUntil > now
      ? { status: "snoozed", snoozedUntil: manual.snoozedUntil, closedAt: null }
      : OPEN;

/** The inbox fields of an own reminder. */
const manualFields = (
  manual: ManualReminder,
  now: string
): Pick<
  Reminder,
  | "title"
  | "note"
  | "severity"
  | "status"
  | "snoozedUntil"
  | "closedAt"
  | "dueAt"
  | "fireAt"
  | "sortAt"
  | "target"
  | "recurrence"
> => ({
  title: manual.title,
  note: manual.note,
  severity: manual.severity,
  ...manualStatus(manual, now),
  dueAt: manual.dueAt,
  // A snooze moves the moment it comes back into the inbox; the due moment stays.
  fireAt:
    manual.status === "snoozed" && manual.snoozedUntil !== null
      ? manual.snoozedUntil
      : manual.dueAt,
  sortAt: manual.dueAt,
  target: manual.target,
  recurrence: manual.recurrence,
});

/**
 * The writes that bring the inbox rows of the own reminders (rule `""`) to the synced records:
 * a new record is inserted, a changed one updated (a new due moment notifies again), the row of
 * a deleted one deleted.
 */
const reconcileManuals = (
  existing: readonly Reminder[],
  manuals: readonly ManualReminder[],
  now: string,
  newId: () => ReminderId
): Required<Pick<Reconciliation, "inserts" | "updates">> & {
  deletes: ReminderId[];
} => {
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const live = new Set<string>();
  const inserts: NewReminder[] = [];
  const updates: { id: ReminderId; patch: ReminderPatch }[] = [];
  for (const manual of manuals) {
    live.add(manual.id);
    const fields = manualFields(manual, now);
    const row = byKey.get(manual.id);
    if (row === undefined) {
      inserts.push({
        ...fields,
        id: newId(),
        ruleId: "",
        key: manual.id,
        detail: "",
        stage: "",
        dueDay: null,
        notifiedStage: null,
        notifiedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      continue;
    }
    const patch: ReminderPatch = {};
    for (const [field, value] of Object.entries(fields)) {
      if (!same(row[field as keyof typeof fields], value)) {
        (patch as Record<string, unknown>)[field] = value;
      }
    }
    if (patch.dueAt !== undefined) {
      patch.notifiedStage = null;
      patch.notifiedAt = null;
    }
    if (Object.keys(patch).length > 0) {
      updates.push({ id: row.id, patch: { ...patch, updatedAt: now } });
    }
  }
  const deletes = existing
    .filter((row) => !live.has(row.key))
    .map((row) => row.id);
  return { inserts, updates, deletes };
};

export type { DecidedStatus, Reconciliation };
export {
  decidedStatus,
  manualFields,
  manualStatus,
  MERGED_STAGE,
  reconcileManuals,
  reconcileRule,
};
