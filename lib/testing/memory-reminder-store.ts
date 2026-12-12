import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import type { Reminder, SyncReminderStore } from "@handijitcom/domain-reminder";
import {
  createSqliteReminderStore,
  migrateReminderSchema,
} from "@handijitcom/domain-reminder/sqlite";

/** The in-memory store, with its database open to a test. */
type MemoryReminderStore = SyncReminderStore & {
  /** Every inbox row, in the order they were made. */
  rows: () => Reminder[];
  /** The in-memory database, to read the synced tables. */
  db: DatabaseSync;
  /** Its `@handijitcom/data` context (journal, node, clock). */
  context: DataContext;
  close: () => void;
};

/** Options of `createMemoryReminderStore`. */
type MemoryReminderStoreOptions = {
  /** The data context's clock in milliseconds (the records' times). Default `Date.now()`. */
  now?: () => number;
  /** The signed-in user the journal names. Default none. */
  actor?: () => string | null;
};

/**
 * A reminder store over an in-memory SQLite database with `@handijitcom/data`'s tables and this
 * package's migrated: the SQLite store itself, so a program's tests of its own rules run on
 * the same SQL as the program. Close it when done.
 */
const createMemoryReminderStore = ({
  now,
  actor,
}: MemoryReminderStoreOptions = {}): MemoryReminderStore => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migrateReminderSchema(db);
  const context = createDataContext(db, {
    ...(now === undefined ? {} : { now }),
    ...(actor === undefined ? {} : { actor }),
  });
  const store = createSqliteReminderStore({ context });
  return {
    ...store,
    rows: () => allRows(db, store),
    db,
    context,
    close: () => {
      db.close();
    },
  };
};

/** Every inbox row, in the order they were made. */
const allRows = (db: DatabaseSync, store: SyncReminderStore): Reminder[] =>
  (
    db.prepare("SELECT DISTINCT rule_id FROM reminder_item").all() as {
      rule_id: string;
    }[]
  )
    .flatMap((row) => store.rowsOfRule(row.rule_id))
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
    );

export type { MemoryReminderStore, MemoryReminderStoreOptions };
export { createMemoryReminderStore };
