import type { Row } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import { MERGED_STAGE, TASK_RULE_ID } from "@handijitcom/domain-reminder";
import type {
  DecisionStatus,
  ReminderTexts,
  TaskKindDefinition,
} from "@handijitcom/domain-reminder";

import { keyedId } from "./keyed-id";
import { insertKeyed } from "./keyed-row";
import { REMINDER_TABLES } from "./tables";

type DecisionRow = Row & {
  id: string;
  version: number;
  due_day: string | null;
  stage: string;
  status: DecisionStatus;
  snoozed_until: string | null;
  note: string;
  closed_at: string | null;
};

type TaskRow = Row & {
  id: string;
  version: number;
  kind: string | null;
  assignee_user_id: string | null;
  due_date: string | null;
};

type ItemRow = {
  id: string;
  status: string;
  stage: string;
  due_day: string | null;
};

/** How many rows followed the merged record, and how many of them met one that was there. */
type MergeReport = { moved: number; merged: number };

type SubjectMergeOptions = {
  context: DataContext;
  taskKinds: readonly TaskKindDefinition[];
  texts: ReminderTexts;
};

/** The earlier of two days; null is none. */
const earlier = (a: string | null, b: string | null): string | null =>
  a === null || (b !== null && b < a) ? b : a;

/**
 * Moves the reminders' side of a merged record: the tasks and the own reminders about it, the
 * decisions on the reminders whose key names it, and this computer's inbox rows. Where both
 * records had the same reminder one stays, and what either had silenced stays silenced. Call it
 * inside the merge's transaction.
 */
const createReminderMerge = ({
  context,
  taskKinds,
  texts,
}: SubjectMergeOptions): ((
  type: string,
  fromId: string,
  toId: string,
  reason: string | null
) => MergeReport) => {
  const { db } = context;
  const decisions = createStore<DecisionRow>(context, REMINDER_TABLES.decision);
  const tasks = createStore<TaskRow>(context, REMINDER_TABLES.task);
  const singleOpen = new Set(
    taskKinds.filter((kind) => kind.singleOpen === true).map((kind) => kind.id)
  );

  const decisionOf = (ruleId: string, key: string): DecisionRow | undefined =>
    decisions.list({
      where: "rule_id = ? AND item_key = ?",
      params: [ruleId, key],
    })[0];

  const itemOf = (ruleId: string, key: string): ItemRow | undefined =>
    db
      .prepare(
        "SELECT id, status, stage, due_day FROM reminder_item WHERE rule_id = ? AND item_key = ?"
      )
      .get(ruleId, key) as ItemRow | undefined;

  /**
   * How long a decision silences its reminder now ("9999" for done), "" when it does not: one
   * made for another due day, or for an earlier stage, holds no more.
   */
  const silence = (
    decision: DecisionRow | undefined,
    item: ItemRow | undefined
  ): string => {
    if (decision === undefined) return "";
    const isMerged = decision.stage === MERGED_STAGE;
    if (
      !isMerged &&
      item !== undefined &&
      (decision.due_day ?? item.due_day) !== item.due_day
    )
      return "";
    if (decision.status === "done") return "9999";
    const until = decision.snoozed_until ?? "";
    return until > context.now() &&
      (isMerged || item === undefined || item.stage === decision.stage)
      ? until
      : "";
  };

  /** Brings one reminder of a rule to its new key, with its decision and its inbox row. */
  const moveReminder = (
    ruleId: string,
    fromKey: string,
    toKey: string,
    reason: string | null
  ): MergeReport => {
    const from = decisionOf(ruleId, fromKey);
    const to = decisionOf(ruleId, toKey);
    const fromItem = itemOf(ruleId, fromKey);
    const toItem = itemOf(ruleId, toKey);
    const fromSilence = silence(from, fromItem);
    const toSilence = silence(to, toItem);
    const isSilent = fromSilence !== "" || toSilence !== "";
    const base = fromSilence > toSilence ? from : (to ?? from);

    if (base !== undefined) {
      const notes = [to?.note, from?.note].filter(Boolean);
      const values = {
        // The merged record's day may differ from both: the next evaluation settles it.
        ...(isSilent && base.due_day !== null
          ? { due_day: null, stage: MERGED_STAGE }
          : { due_day: base.due_day, stage: base.stage }),
        status: base.status,
        snoozed_until: base.snoozed_until,
        closed_at: base.closed_at,
        note: [...new Set(notes)].join("\n"),
      };
      if (from !== undefined)
        decisions.remove(from.id, from.version, { reason });
      if (to !== undefined)
        decisions.update(to.id, to.version, values, { reason });
      else
        insertKeyed(
          decisions,
          keyedId(REMINDER_TABLES.decision.name, [ruleId, toKey]),
          { rule_id: ruleId, item_key: toKey, ...values }
        );
    }

    if (fromItem !== undefined) {
      const isFromKept = toItem === undefined || toItem.status === "resolved";
      const goes = isFromKept ? toItem : fromItem;
      if (goes !== undefined)
        db.prepare("DELETE FROM reminder_item WHERE id = ?").run(goes.id);
      db.prepare("UPDATE reminder_item SET item_key = ? WHERE id = ?").run(
        toKey,
        (isFromKept ? fromItem : toItem).id
      );
    }
    if (isSilent && base !== undefined)
      db.prepare(
        `UPDATE reminder_item SET status = ?, snoozed_until = ?, closed_at = ?
         WHERE rule_id = ? AND item_key = ? AND status <> 'resolved'`
      ).run(base.status, base.snoozed_until, base.closed_at, ruleId, toKey);

    return {
      moved: from === undefined ? 0 : 1,
      merged: from === undefined || to === undefined ? 0 : 1,
    };
  };

  /**
   * One open task per record for a type that allows one: of the two that meet, the kept
   * record's stays (the other's when only that one was put off) with the earlier due date, and
   * the other is cancelled with a note. Answers how many it cancelled.
   */
  const settleTasks = (
    type: string,
    fromId: string,
    toId: string,
    reason: string | null
  ): number => {
    const openOf = (id: string): TaskRow[] =>
      tasks.list({
        where: "status = 'open' AND target_type = ? AND target_id = ?",
        params: [type, id],
      });
    const isPutOff = ({ id }: TaskRow): boolean =>
      silence(decisionOf(TASK_RULE_ID, id), itemOf(TASK_RULE_ID, id)) !== "";
    let settled = 0;
    for (const from of openOf(fromId)) {
      if (from.kind === null || !singleOpen.has(from.kind)) continue;
      const to = openOf(toId).find((task) => task.kind === from.kind);
      if (to === undefined) continue;
      const [stays, goes] =
        isPutOff(from) && !isPutOff(to) ? [from, to] : [to, from];
      tasks.update(
        goes.id,
        goes.version,
        {
          status: "cancelled",
          result_note: texts.taskMergedNote,
          closed_at: context.now(),
        },
        { reason }
      );
      tasks.update(
        stays.id,
        stays.version,
        {
          // A day moved would start a put-off reminder over.
          due_date: isPutOff(stays)
            ? stays.due_date
            : earlier(stays.due_date, goes.due_date),
          assignee_user_id: stays.assignee_user_id ?? goes.assignee_user_id,
        },
        { reason }
      );
      settled += 1;
    }
    return settled;
  };

  return (type, fromId, toId, reason) => {
    const report = {
      moved: 0,
      merged: settleTasks(type, fromId, toId, reason),
    };

    for (const table of [
      REMINDER_TABLES.task.name,
      REMINDER_TABLES.manual.name,
    ]) {
      const rows = db
        .prepare(
          `SELECT id FROM ${table} WHERE target_type = ? AND target_id = ?`
        )
        .all(type, fromId) as { id: string }[];
      for (const { id } of rows) {
        // The bond moves without a new version, as data's `mergeRecords` moves a reference.
        db.prepare(`UPDATE ${table} SET target_id = ? WHERE id = ?`).run(
          toId,
          id
        );
        context.journal.append({
          table,
          rowId: id,
          op: "update",
          version: null,
          changes: { target_id: [fromId, toId] },
          reason,
        });
      }
      report.moved += rows.length;
    }

    // A decision has no record column: its key is the source's, and names the record by its id.
    const reminders = db
      .prepare(
        `SELECT rule_id AS ruleId, item_key AS key FROM reminder_decision
           WHERE deleted_at IS NULL AND instr(item_key, ?1) > 0
         UNION
         SELECT rule_id, item_key FROM reminder_item WHERE instr(item_key, ?1) > 0`
      )
      .all(fromId) as { ruleId: string; key: string }[];
    for (const { ruleId, key } of reminders) {
      const done = moveReminder(
        ruleId,
        key,
        key.replaceAll(fromId, toId),
        reason
      );
      report.moved += done.moved;
      report.merged += done.merged;
    }
    db.prepare(
      "UPDATE reminder_item SET target_id = ? WHERE target_type = ? AND target_id = ?"
    ).run(toId, type, fromId);
    return report;
  };
};

export type { MergeReport };
export { createReminderMerge };
