import { searchText, searchWords } from "@handijitcom/data";
import type { Row } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import type { DataContext, SqlValue, Store } from "@handijitcom/data/sqlite";
import type { CalendarRule } from "@handijitcom/recurrence";
import type {
  DecisionId,
  DecisionWrite,
  ManualFields,
  ManualReminder,
  ManualReminderId,
  NewReminder,
  RecordWrite,
  Reminder,
  ReminderChanges,
  ReminderCounts,
  ReminderData,
  ReminderDecision,
  ReminderId,
  ReminderPage,
  ReminderPatch,
  ReminderQuery,
  ReminderTarget,
  RuleSettings,
  SyncReminderStore,
  Task,
  TaskFields,
  TaskId,
  TaskPage,
  TaskQuery,
} from "@handijitcom/domain-reminder";
import {
  normalizeQuery,
  normalizeTaskQuery,
} from "@handijitcom/domain-reminder";

import { keyedId } from "./keyed-id";
import { REMINDER_TABLES } from "./tables";

/** Options of `createSqliteReminderStore`. */
type SqliteReminderStoreOptions = {
  /**
   * The program's `@handijitcom/data` context of the open file (`createDataContext`): its
   * connection, transaction, clock, actor and journal. `migrateReminderSchema` must have run.
   */
  context: DataContext;
};

type ItemRow = {
  id: ReminderId;
  rule_id: string;
  item_key: string;
  title: string;
  detail: string;
  note: string;
  severity: Reminder["severity"];
  status: Reminder["status"];
  stage: string;
  due_day: string | null;
  due_at: string | null;
  fire_at: string;
  sort_at: string;
  snoozed_until: string | null;
  notified_stage: string | null;
  notified_at: string | null;
  outbound_stage: string | null;
  outbound_status: Reminder["outboundStatus"];
  outbound_error: string | null;
  target_type: string | null;
  target_id: string | null;
  recurrence: string | null;
  data: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
};

type Common = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
};

const parseJson = <T>(text: unknown, fallback: T): T => {
  if (typeof text !== "string") return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

const targetOf = (
  row: Readonly<Record<string, unknown>>
): ReminderTarget | null =>
  typeof row.target_type === "string" && typeof row.target_id === "string"
    ? { type: row.target_type, id: row.target_id }
    : null;

const flagOf = (value: unknown): boolean | null =>
  value === null || value === undefined ? null : value === 1;

const fromItem = (row: ItemRow): Reminder => ({
  id: row.id,
  ruleId: row.rule_id,
  key: row.item_key,
  title: row.title,
  detail: row.detail,
  note: row.note,
  severity: row.severity,
  status: row.status,
  stage: row.stage,
  dueDay: row.due_day,
  dueAt: row.due_at,
  fireAt: row.fire_at,
  sortAt: row.sort_at,
  snoozedUntil: row.snoozed_until,
  notifiedStage: row.notified_stage,
  notifiedAt: row.notified_at,
  outboundStage: row.outbound_stage,
  outboundStatus: row.outbound_status,
  outboundError: row.outbound_error,
  target: targetOf(row),
  recurrence: parseJson<CalendarRule | null>(row.recurrence, null),
  data: parseJson<ReminderData>(row.data, {}),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  closedAt: row.closed_at,
});

const fromDecision = (row: Row): ReminderDecision => {
  const common = row as Common;
  return {
    id: common.id as DecisionId,
    version: common.version,
    ruleId: row.rule_id as string,
    key: row.item_key as string,
    dueDay: row.due_day as string | null,
    stage: row.stage as string,
    status: row.status as ReminderDecision["status"],
    snoozedUntil: row.snoozed_until as string | null,
    note: row.note as string,
    closedAt: row.closed_at as string | null,
    createdAt: common.created_at,
    updatedAt: common.updated_at,
  };
};

const fromManual = (row: Row): ManualReminder => {
  const common = row as Common;
  return {
    id: common.id as ManualReminderId,
    version: common.version,
    title: row.title as string,
    note: row.note as string,
    severity: row.severity as ManualReminder["severity"],
    status: row.status as ManualReminder["status"],
    dueAt: row.due_at as string,
    snoozedUntil: row.snoozed_until as string | null,
    recurrence: parseJson<CalendarRule | null>(row.recurrence, null),
    target: targetOf(row),
    closedAt: row.closed_at as string | null,
    createdAt: common.created_at,
    updatedAt: common.updated_at,
  };
};

const fromTask = (row: Row): Task => {
  const common = row as Common;
  return {
    id: common.id as TaskId,
    version: common.version,
    title: row.title as string,
    description: row.description as string,
    kind: (row.kind as string | null | undefined) ?? null,
    target: targetOf(row),
    assigneeUserId: row.assignee_user_id as string | null,
    dueDate: row.due_date as string | null,
    status: row.status as Task["status"],
    resultNote: row.result_note as string,
    closedAt: row.closed_at as string | null,
    createdBy: row.created_by as string | null,
    createdAt: common.created_at,
    updatedAt: common.updated_at,
  };
};

/** The column of each record field; `target` writes two. */
const MANUAL_COLUMNS: Record<Exclude<keyof ManualFields, "target">, string> = {
  title: "title",
  note: "note",
  severity: "severity",
  status: "status",
  dueAt: "due_at",
  snoozedUntil: "snoozed_until",
  recurrence: "recurrence",
  closedAt: "closed_at",
};

const TASK_COLUMNS: Record<Exclude<keyof TaskFields, "target">, string> = {
  title: "title",
  description: "description",
  kind: "kind",
  assigneeUserId: "assignee_user_id",
  dueDate: "due_date",
  status: "status",
  resultNote: "result_note",
  closedAt: "closed_at",
  createdBy: "created_by",
};

/** A record's fields as its columns (only the fields given). */
const columnsOf = (
  fields: Readonly<Record<string, unknown>>,
  names: Readonly<Record<string, string>>
): Record<string, unknown> => {
  const values: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(fields)) {
    if (field === "target") {
      const target = value as ReminderTarget | null;
      values.target_type = target?.type ?? null;
      values.target_id = target?.id ?? null;
    } else {
      values[names[field] as string] = value;
    }
  }
  return values;
};

/** Applies a synced record's write through its `@handijitcom/data` store. */
const writeRecord = <I extends string, F extends object>(
  store: Store,
  write: RecordWrite<I, F>,
  names: Readonly<Record<string, string>>
): void => {
  if (write.op === "insert") {
    store.insert({
      id: write.id,
      ...columnsOf(write.values as Readonly<Record<string, unknown>>, names),
    });
  } else if (write.op === "update") {
    store.update(
      write.id,
      write.version,
      columnsOf(write.patch as Readonly<Record<string, unknown>>, names)
    );
  } else {
    store.remove(write.id, write.version);
  }
};

/** The columns of an inbox patch's fields; `target` writes two. */
const ITEM_COLUMNS: Record<
  Exclude<keyof ReminderPatch, "target">,
  { column: string; json?: true }
> = {
  title: { column: "title" },
  detail: { column: "detail" },
  note: { column: "note" },
  severity: { column: "severity" },
  status: { column: "status" },
  stage: { column: "stage" },
  dueDay: { column: "due_day" },
  dueAt: { column: "due_at" },
  fireAt: { column: "fire_at" },
  sortAt: { column: "sort_at" },
  snoozedUntil: { column: "snoozed_until" },
  notifiedStage: { column: "notified_stage" },
  notifiedAt: { column: "notified_at" },
  outboundStage: { column: "outbound_stage" },
  outboundStatus: { column: "outbound_status" },
  outboundError: { column: "outbound_error" },
  recurrence: { column: "recurrence", json: true },
  data: { column: "data", json: true },
  updatedAt: { column: "updated_at" },
  closedAt: { column: "closed_at" },
};

const SEVERITY_RANK =
  "CASE severity WHEN 'critical' THEN 2 WHEN 'warning' THEN 1 ELSE 0 END";

const ORDER: Record<ReminderQuery["view"], string> = {
  due: `${SEVERITY_RANK} DESC, sort_at, id`,
  upcoming: "fire_at, id",
  snoozed: "snoozed_until, id",
  closed: "closed_at DESC, id DESC",
  all: "sort_at, id",
};

const INSERT_ITEM_SQL = `INSERT INTO reminder_item (
  id, rule_id, item_key, title, detail, note, folded_text, severity, status, stage, due_day,
  due_at, fire_at, sort_at, snoozed_until, notified_stage, notified_at, outbound_stage,
  outbound_status, outbound_error, target_type, target_id, recurrence, data, created_at,
  updated_at, closed_at
) VALUES (${Array.from({ length: 27 }, () => "?").join(", ")})`;

const insertValues = (item: NewReminder): SqlValue[] => [
  item.id,
  item.ruleId,
  item.key,
  item.title,
  item.detail,
  item.note,
  searchText(item.title, item.detail, item.note),
  item.severity,
  item.status,
  item.stage,
  item.dueDay,
  item.dueAt,
  item.fireAt,
  item.sortAt,
  item.snoozedUntil,
  item.notifiedStage,
  item.notifiedAt,
  item.outboundStage,
  item.outboundStatus,
  item.outboundError,
  item.target?.type ?? null,
  item.target?.id ?? null,
  item.recurrence === null ? null : JSON.stringify(item.recurrence),
  JSON.stringify(item.data),
  item.createdAt,
  item.updatedAt,
  item.closedAt,
];

/** Words of a search as `LIKE` conditions on a folded column. */
const searchClauses = (
  column: string,
  search: string
): { clauses: string[]; values: string[] } => {
  const words = searchWords(search, 8);
  // Folded words hold only a–z and digits: nothing in them reads as a LIKE wildcard.
  return {
    clauses: words.map(() => `${column} LIKE ?`),
    values: words.map((word) => `%${word}%`),
  };
};

/**
 * The reminder store over the program's `@handijitcom/data` context: the synced records (rule
 * settings, decisions, own reminders, tasks) through data's record stores (common columns,
 * optimistic lock, soft delete, journal), the inbox and the service's state as this
 * installation's own rows; synchronous like node:sqlite, every `apply` in one transaction. It
 * never opens a file or runs a migration itself.
 */
const createSqliteReminderStore = ({
  context,
}: SqliteReminderStoreOptions): SyncReminderStore => {
  const { db, transaction } = context;
  const rules = createStore(context, REMINDER_TABLES.rule);
  const decisions = createStore(context, REMINDER_TABLES.decision);
  const manuals = createStore(context, REMINDER_TABLES.manual);
  const tasks = createStore(context, REMINDER_TABLES.task);

  const one = (id: ReminderId): ItemRow | undefined =>
    db.prepare("SELECT * FROM reminder_item WHERE id = ?").get(id) as
      ItemRow | undefined;

  const applyPatch = (id: ReminderId, patch: ReminderPatch): void => {
    const sets: string[] = [];
    const values: SqlValue[] = [];
    for (const [key, value] of Object.entries(patch)) {
      if (key === "target") {
        const target = value as ReminderPatch["target"];
        sets.push("target_type = ?", "target_id = ?");
        values.push(target?.type ?? null, target?.id ?? null);
        continue;
      }
      const spec = ITEM_COLUMNS[key as keyof typeof ITEM_COLUMNS] as
        (typeof ITEM_COLUMNS)[keyof typeof ITEM_COLUMNS] | undefined;
      if (spec === undefined) {
        throw new TypeError(`apply: a reminder has no field ${key}`);
      }
      sets.push(`${spec.column} = ?`);
      values.push(
        spec.json === true
          ? value === null
            ? null
            : JSON.stringify(value)
          : (value as SqlValue)
      );
    }
    if (sets.length === 0) return;
    db.prepare(`UPDATE reminder_item SET ${sets.join(", ")} WHERE id = ?`).run(
      ...values,
      id
    );
    if ("title" in patch || "detail" in patch || "note" in patch) {
      const row = one(id);
      if (row !== undefined) {
        db.prepare("UPDATE reminder_item SET folded_text = ? WHERE id = ?").run(
          searchText(row.title, row.detail, row.note),
          id
        );
      }
    }
  };

  /**
   * Adds the row of a business key under its keyed id, or brings back the soft-deleted row
   * that already holds that id (a decision taken back, a rule's row a merge removed) with the
   * new values: one id per key, never a second row.
   */
  const insertKeyed = (
    store: Store,
    id: string,
    values: Readonly<Record<string, unknown>>
  ): void => {
    const deleted = store.get(id, { deleted: true });
    if (deleted === undefined) {
      store.insert({ id, ...values });
      return;
    }
    const restored = store.restore(id, deleted.version as number);
    store.update(id, restored.version as number, values);
  };

  const liveDecision = (ruleId: string, key: string): Row | undefined =>
    decisions.list({
      where: "rule_id = ? AND item_key = ?",
      params: [ruleId, key],
    })[0];

  const writeDecision = (write: DecisionWrite): void => {
    const existing = liveDecision(write.ruleId, write.key);
    // A decision with nothing in it (open, no note) is no decision: the row goes.
    if (write.status === "open" && write.note === "") {
      if (existing !== undefined) {
        decisions.remove(existing.id as string, existing.version as number);
      }
      return;
    }
    const values = {
      due_day: write.dueDay,
      stage: write.stage,
      status: write.status,
      snoozed_until: write.snoozedUntil,
      note: write.note,
      closed_at: write.closedAt,
    };
    if (existing === undefined) {
      insertKeyed(
        decisions,
        keyedId(REMINDER_TABLES.decision.name, [write.ruleId, write.key]),
        { rule_id: write.ruleId, item_key: write.key, ...values }
      );
    } else {
      decisions.update(
        existing.id as string,
        existing.version as number,
        values
      );
    }
  };

  const filterOf = (
    query: ReturnType<typeof normalizeQuery>,
    now: string
  ): { where: string; values: SqlValue[] } => {
    const clauses: string[] = [];
    const values: SqlValue[] = [];
    switch (query.view) {
      case "due":
        clauses.push("status = 'open' AND fire_at <= ?");
        values.push(now);
        break;
      case "upcoming":
        clauses.push("status = 'open' AND fire_at > ?");
        values.push(now);
        break;
      case "snoozed":
        clauses.push("status = 'snoozed'");
        break;
      case "closed":
        clauses.push("status IN ('done', 'resolved')");
        break;
      case "all":
        break;
    }
    if (query.ruleId !== undefined) {
      clauses.push("rule_id = ?");
      values.push(query.ruleId);
    }
    if (query.target !== undefined) {
      clauses.push("target_type = ? AND target_id = ?");
      values.push(query.target.type, query.target.id);
    }
    const search = searchClauses("folded_text", query.search);
    clauses.push(...search.clauses);
    values.push(...search.values);
    return {
      where: clauses.length === 0 ? "" : `WHERE ${clauses.join(" AND ")}`,
      values,
    };
  };

  const taskFilter = (
    query: ReturnType<typeof normalizeTaskQuery>
  ): { where: string; params: SqlValue[] } => {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (query.status !== "all") {
      clauses.push("status = ?");
      params.push(query.status);
    }
    if (query.assigneeUserId !== undefined) {
      if (query.assigneeUserId === null) {
        clauses.push("assignee_user_id IS NULL");
      } else {
        clauses.push("assignee_user_id = ?");
        params.push(query.assigneeUserId);
      }
    }
    if (query.withoutTarget === true) {
      clauses.push("target_type IS NULL");
    } else if (query.target !== undefined) {
      clauses.push("target_type = ? AND target_id = ?");
      params.push(query.target.type, query.target.id);
    }
    if (query.kind === null) {
      clauses.push("kind IS NULL");
    } else if (query.kind !== undefined) {
      clauses.push("kind = ?");
      params.push(query.kind);
    }
    if (query.dueBefore !== undefined) {
      clauses.push("due_date IS NOT NULL AND due_date < ?");
      params.push(query.dueBefore);
    }
    const search = searchClauses("search", query.search);
    clauses.push(...search.clauses);
    params.push(...search.values);
    return {
      where: clauses.length === 0 ? "1" : clauses.join(" AND "),
      params,
    };
  };

  return {
    readState: (key) => {
      const row = db
        .prepare("SELECT value FROM reminder_state WHERE key = ?")
        .get(key) as { value: string } | undefined;
      return row?.value ?? null;
    },
    writeState: (key, value) => {
      if (value === null) {
        db.prepare("DELETE FROM reminder_state WHERE key = ?").run(key);
      } else {
        db.prepare(
          `INSERT INTO reminder_state (key, value) VALUES (?, ?)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`
        ).run(key, value);
      }
    },
    ruleSettings: () =>
      rules
        .list({ orderBy: "rule_id" })
        .map((row): RuleSettings => ({
          ruleId: row.rule_id as string,
          enabled: flagOf(row.enabled),
          offsets: parseJson<number[] | null>(row.offsets, null),
          desktop: flagOf(row.desktop),
          outbound: flagOf(row.outbound),
        }))
        .filter(
          (settings) =>
            settings.enabled !== null ||
            settings.offsets !== null ||
            settings.desktop !== null ||
            settings.outbound !== null
        ),
    saveRuleSettings: ({ ruleId, enabled, offsets, desktop, outbound }) => {
      transaction(() => {
        const values = { enabled, offsets, desktop, outbound };
        const existing = rules.list({
          where: "rule_id = ?",
          params: [ruleId],
        })[0];
        if (existing !== undefined) {
          // The row stays when every field returns to the default: one id per rule on every
          // computer, never a second row for the same rule.
          rules.update(
            existing.id as string,
            existing.version as number,
            values
          );
        } else if (
          enabled !== null ||
          offsets !== null ||
          desktop !== null ||
          outbound !== null
        ) {
          insertKeyed(rules, keyedId(REMINDER_TABLES.rule.name, [ruleId]), {
            rule_id: ruleId,
            ...values,
          });
        }
      });
    },
    rowsOfRule: (ruleId) =>
      (
        db
          .prepare(
            "SELECT * FROM reminder_item WHERE rule_id = ? ORDER BY created_at, id"
          )
          .all(ruleId) as ItemRow[]
      ).map(fromItem),
    pending: (now) =>
      (
        db
          .prepare(
            `SELECT * FROM reminder_item
             WHERE (status = 'snoozed' AND snoozed_until <= ?)
                OR (status = 'open' AND fire_at <= ?
                    AND (notified_stage IS NULL OR notified_stage <> stage))
             ORDER BY ${ORDER.due}`
          )
          .all(now, now) as ItemRow[]
      ).map(fromItem),
    get: (id) => {
      const row = one(id);
      return row === undefined ? null : fromItem(row);
    },
    list: (query, now): ReminderPage => {
      const normalized = normalizeQuery(query);
      const { where, values } = filterOf(normalized, now);
      const total = (
        db
          .prepare(`SELECT COUNT(*) AS total FROM reminder_item ${where}`)
          .get(...values) as { total: number }
      ).total;
      const items = (
        db
          .prepare(
            `SELECT * FROM reminder_item ${where}
             ORDER BY ${ORDER[normalized.view]} LIMIT ? OFFSET ?`
          )
          .all(...values, normalized.limit, normalized.offset) as ItemRow[]
      ).map(fromItem);
      return { items, total: Number(total) };
    },
    counts: (now, today): ReminderCounts => {
      const row = db
        .prepare(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'open' AND fire_at <= ?1) AS due,
             COUNT(*) FILTER (WHERE status = 'open' AND fire_at <= ?1 AND (
               (due_day IS NOT NULL AND due_day < ?2)
               OR (due_day IS NULL AND due_at IS NOT NULL AND due_at < ?1))) AS overdue,
             COUNT(*) FILTER (WHERE status = 'open' AND fire_at <= ?1
               AND severity = 'critical') AS critical,
             COUNT(*) FILTER (WHERE status = 'open' AND fire_at > ?1) AS upcoming,
             COUNT(*) FILTER (WHERE status = 'snoozed') AS snoozed
           FROM reminder_item`
        )
        .get(now, today) as Record<keyof ReminderCounts, number>;
      return {
        due: Number(row.due),
        overdue: Number(row.overdue),
        critical: Number(row.critical),
        upcoming: Number(row.upcoming),
        snoozed: Number(row.snoozed),
      };
    },
    purge: (closedBefore) =>
      Number(
        db
          .prepare(
            `DELETE FROM reminder_item
             WHERE status IN ('done', 'resolved') AND closed_at < ?`
          )
          .run(closedBefore).changes
      ),
    decisions: (ruleId) =>
      decisions
        .list({ where: "rule_id = ?", params: [ruleId] })
        .map(fromDecision),
    manuals: () => manuals.list({ orderBy: "due_at, id" }).map(fromManual),
    getManual: (id) => {
      const row = manuals.get(id);
      return row === undefined ? null : fromManual(row);
    },
    tasks: (query: TaskQuery): TaskPage => {
      const normalized = normalizeTaskQuery(query);
      const { where, params } = taskFilter(normalized);
      return {
        items: tasks
          .list({
            where,
            params,
            orderBy: "due_date IS NULL, due_date, created_at, id",
            limit: normalized.limit,
            offset: normalized.offset,
          })
          .map(fromTask),
        total: tasks.count({ where, params }),
      };
    },
    getTask: (id) => {
      const row = tasks.get(id);
      return row === undefined ? null : fromTask(row);
    },
    dueTasks: (until) =>
      tasks
        .list({
          where: "status = 'open' AND due_date IS NOT NULL AND due_date <= ?",
          params: [until],
          orderBy: "due_date, id",
        })
        .map(fromTask),
    apply: ({
      inserts = [],
      updates = [],
      deletes = [],
      decisions: decisionWrites = [],
      manuals: manualWrites = [],
      tasks: taskWrites = [],
    }: ReminderChanges) => {
      transaction(() => {
        for (const write of manualWrites) {
          writeRecord(manuals, write, MANUAL_COLUMNS);
        }
        for (const write of taskWrites) writeRecord(tasks, write, TASK_COLUMNS);
        for (const write of decisionWrites) writeDecision(write);
        const insert = db.prepare(INSERT_ITEM_SQL);
        for (const item of inserts) insert.run(...insertValues(item));
        for (const { id, patch } of updates) applyPatch(id, patch);
        for (const id of deletes) {
          db.prepare("DELETE FROM reminder_item WHERE id = ?").run(id);
        }
      });
    },
  };
};

export type { SqliteReminderStoreOptions };
export { createSqliteReminderStore };
