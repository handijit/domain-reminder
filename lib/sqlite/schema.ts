import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
  migrateModule,
  moduleSchemaVersion,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";
import type { SqlConnection, Transaction } from "@handijitcom/data/sqlite";

import { REMINDER_TABLES } from "./tables";

/**
 * The reminder tables of the first schema step (ORTAK §2, §3; declared in `REMINDER_TABLES`).
 *
 * - The user's records are main tables with the common columns (a UUIDv7 `id`, `version`,
 *   ISO 8601 `created_at` and `updated_at`, `deleted_at`) and travel to the other computers:
 *   `reminder_rule` (a rule's settings, one live row per rule), `reminder_decision` (done,
 *   snoozed or a note on a rule's reminder, one live row per rule and key), `reminder_manual`
 *   (the own reminders) and `reminder_task`. A rule's settings and a decision take an id
 *   derived from their business key (`keyedId`), the same on every computer, so the sync merges
 *   two computers' rows for one key as one record.
 * - `reminder_item` is the inbox of this computer (auxiliary, never synced): the rules'
 *   reminders are made again from the rules on every computer, the decisions and the own
 *   reminders are laid over them, and the notification state is this computer's own.
 *   `folded_text` is the folded title, detail and note the inbox search reads (`searchText`).
 * - `reminder_state` holds the service's settings and its last digest and clean-up days.
 * - Instants are ISO 8601 UTC texts, days `YYYY-MM-DD`; a record reference is a polymorphic
 *   `target_type` (`party.account`) and `target_id`.
 */
const REMINDER_SCHEMA_SQL = `
CREATE TABLE reminder_rule (
  ${COMMON_COLUMNS_SQL},
  rule_id TEXT NOT NULL,
  enabled INTEGER CHECK (enabled IN (0, 1)),
  offsets TEXT,
  desktop INTEGER CHECK (desktop IN (0, 1))
);
CREATE UNIQUE INDEX reminder_rule_rule_idx ON reminder_rule (rule_id)
  WHERE deleted_at IS NULL;

CREATE TABLE reminder_decision (
  ${COMMON_COLUMNS_SQL},
  rule_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  due_day TEXT,
  stage TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('open', 'snoozed', 'done')),
  snoozed_until TEXT,
  note TEXT NOT NULL DEFAULT '',
  closed_at TEXT
);
CREATE UNIQUE INDEX reminder_decision_key_idx ON reminder_decision (rule_id, item_key)
  WHERE deleted_at IS NULL;

CREATE TABLE reminder_manual (
  ${COMMON_COLUMNS_SQL},
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'warning', 'critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'snoozed', 'done')),
  due_at TEXT NOT NULL,
  snoozed_until TEXT,
  recurrence TEXT,
  target_type TEXT,
  target_id TEXT,
  closed_at TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK ((target_type IS NULL) = (target_id IS NULL))
);
CREATE INDEX reminder_manual_due_idx ON reminder_manual (due_at)
  WHERE deleted_at IS NULL;

CREATE TABLE reminder_task (
  ${COMMON_COLUMNS_SQL},
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  target_type TEXT,
  target_id TEXT,
  assignee_user_id TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  result_note TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  created_by TEXT,
  kind TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK ((target_type IS NULL) = (target_id IS NULL))
);
CREATE INDEX reminder_task_status_idx ON reminder_task (status, due_date)
  WHERE deleted_at IS NULL;
CREATE INDEX reminder_task_target_idx ON reminder_task (target_type, target_id)
  WHERE target_type IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX reminder_task_assignee_idx ON reminder_task (assignee_user_id)
  WHERE assignee_user_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX reminder_task_kind_idx ON reminder_task (kind, target_type, target_id)
  WHERE kind IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE reminder_item (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  rule_id TEXT NOT NULL DEFAULT '',
  item_key TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  folded_text TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'warning', 'critical')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'snoozed', 'done', 'resolved')),
  stage TEXT NOT NULL DEFAULT '',
  due_day TEXT,
  due_at TEXT,
  fire_at TEXT NOT NULL,
  sort_at TEXT NOT NULL,
  snoozed_until TEXT,
  notified_stage TEXT,
  notified_at TEXT,
  target_type TEXT,
  target_id TEXT,
  recurrence TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT,
  UNIQUE (rule_id, item_key)
);
CREATE INDEX reminder_item_status_idx ON reminder_item (status, fire_at);
CREATE INDEX reminder_item_closed_idx ON reminder_item (closed_at)
  WHERE closed_at IS NOT NULL;
CREATE INDEX reminder_item_target_idx ON reminder_item (target_type, target_id)
  WHERE target_type IS NOT NULL;

CREATE TABLE reminder_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
`;

/**
 * The second step: the follow-up core. `reminder_followup_rule` holds the rules over the engine's
 * triggers (`params` is the trigger's own), `reminder_followup` one customer to call for one
 * reason. A rule's follow-up is one per customer, source record and variant among the live rows;
 * one added by hand (no `rule_id`) is not bound by it.
 */
const FOLLOWUP_SCHEMA_SQL = `
CREATE TABLE reminder_followup_rule (
  ${COMMON_COLUMNS_SQL},
  code TEXT,
  name TEXT NOT NULL,
  trigger_code TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
  retry_days INTEGER NOT NULL DEFAULT 1 CHECK (retry_days BETWEEN 1 AND 365),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);
${liveUniqueIndexSql("reminder_followup_rule_code_idx", "reminder_followup_rule", ["code"])};

CREATE TABLE reminder_followup (
  ${COMMON_COLUMNS_SQL},
  rule_id TEXT REFERENCES reminder_followup_rule (id),
  trigger_code TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  anchor_type TEXT,
  anchor_id TEXT,
  variant TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  due_on TEXT NOT NULL,
  next_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'contacted', 'retry', 'booked', 'dismissed', 'closed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  assignee_staff_id TEXT,
  last_outcome TEXT
    CHECK (last_outcome IN ('reached', 'unreachable', 'booked', 'declined')),
  last_result_at TEXT,
  result_note TEXT NOT NULL DEFAULT '',
  booking_type TEXT,
  booking_id TEXT,
  close_reason TEXT
    CHECK (close_reason IN ('resolved', 'subject', 'attempts', 'manual')),
  closed_at TEXT,
  CHECK ((anchor_type IS NULL) = (anchor_id IS NULL)),
  CHECK (rule_id IS NULL OR anchor_id IS NOT NULL),
  CHECK ((booking_type IS NULL) = (booking_id IS NULL)),
  CHECK ((status = 'closed') = (close_reason IS NOT NULL)),
  CHECK ((status IN ('open', 'contacted', 'retry')) = (closed_at IS NULL))
);
${liveUniqueIndexSql("reminder_followup_key_idx", "reminder_followup", ["rule_id", "subject_type", "subject_id", "anchor_type", "anchor_id", "variant"])};
CREATE INDEX reminder_followup_next_idx ON reminder_followup (status, next_on)
  WHERE deleted_at IS NULL;
CREATE INDEX reminder_followup_subject_idx ON reminder_followup (subject_type, subject_id);
CREATE INDEX reminder_followup_anchor_idx ON reminder_followup (anchor_type, anchor_id)
  WHERE anchor_id IS NOT NULL;
CREATE INDEX reminder_followup_assignee_idx ON reminder_followup (assignee_staff_id)
  WHERE assignee_staff_id IS NOT NULL AND deleted_at IS NULL;
`;

/** The steps, in order: the tables of the first release, the follow-up core. */
const REMINDER_SCHEMA_STEPS: readonly string[] = Object.freeze([
  REMINDER_SCHEMA_SQL,
  FOLLOWUP_SCHEMA_SQL,
]);

/** The version this package's store expects. */
const REMINDER_SCHEMA_VERSION = REMINDER_SCHEMA_STEPS.length;

/** The version of the reminder tables in `db` (0 when there are none). Reads only. */
const reminderSchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, "reminder");

/** Options of `migrateReminderSchema`. */
type ReminderMigrateOptions = {
  /** The host's transaction helper; default savepoints, which nest in the host's transaction. */
  transaction?: Transaction;
};

/**
 * Brings the reminder tables to `REMINDER_SCHEMA_VERSION` with `@handijitcom/data`'s module
 * migration (`migrateModule`, version in `reminder_schema`), inside one transaction.
 * Idempotent. Call it from a step of the program's migration chain after `migrateDataTables`
 * (and after its backup), never on its own at start-up; a database newer than this package
 * throws data's `SchemaTooNewError` instead of being changed.
 */
const migrateReminderSchema = (
  db: SqlConnection,
  { transaction }: ReminderMigrateOptions = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: "reminder",
    steps: REMINDER_SCHEMA_STEPS,
    ...(transaction === undefined ? {} : { transaction }),
  });

/**
 * The module as an engine's migration chain takes it (`@handijitcom/engine-kit`'s
 * `defineEngineModule`, ORTAK §8): every engine declares it from here, so its name, layer, tables
 * and steps never drift between engines. It references no other module's tables (`after` is
 * empty).
 */
const REMINDER_MODULE = Object.freeze({
  name: "reminder",
  layer: "domain",
  tables: Object.freeze(Object.values(REMINDER_TABLES)),
  steps: REMINDER_SCHEMA_STEPS,
  after: Object.freeze([]),
} as const);

export type { ReminderMigrateOptions };
export {
  REMINDER_MODULE,
  REMINDER_SCHEMA_SQL,
  REMINDER_SCHEMA_STEPS,
  REMINDER_SCHEMA_VERSION,
  reminderSchemaVersion,
  migrateReminderSchema,
};
