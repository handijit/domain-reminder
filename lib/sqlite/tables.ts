import { defineTable, schemaTable } from "@handijitcom/data";

const PREFIX = "reminder_";

// The module's tables as `@handijitcom/data`'s table registry knows them (ORTAK §2):
// the class of each, its columns with their types, and the fields folded into `search`. The
// stores, the sync, the export archive and the contract gate read these declarations;
// `REMINDER_SCHEMA_V1_SQL` and the later steps make the same tables.

const rule = defineTable({
  name: "reminder_rule",
  prefix: PREFIX,
  class: "main",
  columns: {
    rule_id: { type: "text", specName: "kural_kodu" },
    enabled: { type: "boolean", nullable: true, specName: "acik" },
    offsets: { type: "json", nullable: true, specName: "gun_listesi" },
    desktop: { type: "boolean", nullable: true, specName: "masaustu" },
    outbound: { type: "boolean", nullable: true, specName: "mesaj" },
  },
  description:
    "The user's settings of one of the program's rules (on, days before, desktop, message); null keeps the program's default.",
});

const decision = defineTable({
  name: "reminder_decision",
  prefix: PREFIX,
  class: "main",
  columns: {
    rule_id: { type: "text", specName: "kural_kodu" },
    item_key: { type: "text", specName: "anahtar" },
    due_day: { type: "date", nullable: true, specName: "vade_gunu" },
    stage: { type: "text", specName: "asama" },
    status: { type: "text", specName: "durum" },
    snoozed_until: {
      type: "instant",
      nullable: true,
      specName: "ertelendigi_an",
    },
    note: { type: "text", specName: "not" },
    closed_at: { type: "instant", nullable: true, specName: "kapanis" },
  },
  description:
    "The user's decision on one reminder of a rule (done, snoozed, a note), for its due day; the reminder itself is made again on every computer.",
});

const manual = defineTable({
  name: "reminder_manual",
  prefix: PREFIX,
  class: "main",
  columns: {
    title: { type: "text", specName: "baslik" },
    note: { type: "text", specName: "not" },
    severity: { type: "text", specName: "onem" },
    status: { type: "text", specName: "durum" },
    due_at: { type: "instant", specName: "zaman" },
    snoozed_until: {
      type: "instant",
      nullable: true,
      specName: "ertelendigi_an",
    },
    recurrence: { type: "json", nullable: true, specName: "tekrar" },
    target_type: { type: "text", nullable: true, specName: "kayit_turu" },
    target_id: { type: "text", nullable: true, specName: "kayit_id" },
    closed_at: { type: "instant", nullable: true, specName: "kapanis" },
  },
  search: ["title", "note"],
  description:
    "The user's own reminder: a title, an instant, an optional repetition and the record it is about.",
});

const task = defineTable({
  name: "reminder_task",
  prefix: PREFIX,
  class: "main",
  columns: {
    title: { type: "text", specName: "baslik" },
    description: { type: "text", specName: "aciklama" },
    kind: { type: "text", nullable: true, specName: "tur" },
    target_type: { type: "text", nullable: true, specName: "kayit_turu" },
    target_id: { type: "text", nullable: true, specName: "kayit_id" },
    assignee_user_id: {
      type: "text",
      nullable: true,
      specName: "sorumlu_kullanici_id",
    },
    due_date: { type: "date", nullable: true, specName: "son_tarih" },
    status: { type: "text", specName: "durum" },
    result_note: { type: "text", specName: "sonuc_notu" },
    closed_at: { type: "instant", nullable: true, specName: "kapanis" },
    created_by: { type: "text", nullable: true, specName: "olusturan" },
  },
  search: ["title", "description", "result_note"],
  description:
    "A task: its type, the record it is about, the responsible user, a due date, its status and result.",
});

const item = defineTable({
  name: "reminder_item",
  prefix: PREFIX,
  class: "auxiliary",
  key: ["id"],
  columns: {
    id: { type: "id" },
    rule_id: { type: "text" },
    item_key: { type: "text" },
    title: { type: "text" },
    detail: { type: "text" },
    note: { type: "text" },
    folded_text: { type: "text" },
    severity: { type: "text" },
    status: { type: "text" },
    stage: { type: "text" },
    due_day: { type: "date", nullable: true },
    due_at: { type: "instant", nullable: true },
    fire_at: { type: "instant" },
    sort_at: { type: "instant" },
    snoozed_until: { type: "instant", nullable: true },
    notified_stage: { type: "text", nullable: true },
    notified_at: { type: "instant", nullable: true },
    outbound_stage: { type: "text", nullable: true },
    outbound_status: { type: "text", nullable: true },
    outbound_error: { type: "text", nullable: true },
    target_type: { type: "text", nullable: true },
    target_id: { type: "text", nullable: true },
    recurrence: { type: "json", nullable: true },
    data: { type: "json" },
    created_at: { type: "instant" },
    updated_at: { type: "instant" },
    closed_at: { type: "instant", nullable: true },
  },
  description:
    "The inbox of this computer: the rules' reminders made again on every computer and the own reminders' rows, with their notification state (never synced).",
});

const state = defineTable({
  name: "reminder_state",
  prefix: PREFIX,
  class: "auxiliary",
  key: ["key"],
  columns: {
    key: { type: "text" },
    value: { type: "text" },
  },
  description:
    "The service's own state on this computer: the general settings, the last digest and clean-up days.",
});

/**
 * The module's tables (ORTAK §2): register them with `@handijitcom/data`'s
 * `createTableRegistry` after `DATA_TABLES`. `schema` is the version table
 * `migrateReminderSchema` keeps.
 */
const REMINDER_TABLES = Object.freeze({
  rule,
  decision,
  manual,
  task,
  item,
  state,
  schema: schemaTable(PREFIX),
});

export { REMINDER_TABLES };
