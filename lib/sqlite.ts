// The SQLite entry: the reminder tables over the program's own database connection (a
// node:sqlite `DatabaseSync` in the data process), their schema steps, the store and the follow-up service over
// @handijitcom/data's context. It reaches the pure entry by its published name; the connection
// is injected.
export {
  REMINDER_MODULE,
  migrateReminderSchema,
  REMINDER_SCHEMA_SQL,
  REMINDER_SCHEMA_STEPS,
  REMINDER_SCHEMA_VERSION,
  reminderSchemaVersion,
} from "./sqlite/schema";
export type { ReminderMigrateOptions } from "./sqlite/schema";
export { createFollowupService } from "./sqlite/followup-service";
export type {
  FollowupRules,
  FollowupService,
  FollowupServiceOptions,
} from "./sqlite/followup-service";
export { createSqliteReminderStore } from "./sqlite/sqlite-reminder-store";
export type { SqliteReminderStoreOptions } from "./sqlite/sqlite-reminder-store";
export { REMINDER_TABLES } from "./sqlite/tables";
// The synchronous task service, for an engine that writes tasks inside its own transaction.
export { createTaskService } from "@handijitcom/domain-reminder";
export type {
  TaskService,
  TaskServiceOptions,
} from "@handijitcom/domain-reminder";
