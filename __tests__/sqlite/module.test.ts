import { DatabaseSync } from "node:sqlite";

import {
  migrateDataTables,
  migrateModule,
  moduleSchemaVersion,
} from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import {
  REMINDER_MODULE,
  REMINDER_SCHEMA_VERSION,
  REMINDER_TABLES,
} from "../../lib/sqlite";

describe("REMINDER_MODULE", () => {
  test("should declare the module an engine's migration chain takes, frozen", () => {
    expect(REMINDER_MODULE.name).toBe("reminder");
    expect(REMINDER_MODULE.layer).toBe("domain");
    expect(REMINDER_MODULE.after).toEqual([]);
    expect(REMINDER_MODULE.tables).toEqual(Object.values(REMINDER_TABLES));
    expect(REMINDER_MODULE.steps).toHaveLength(REMINDER_SCHEMA_VERSION);
    expect(
      REMINDER_MODULE.tables.every((table) => table.prefix === "reminder_")
    ).toBe(true);
    for (const part of [
      REMINDER_MODULE,
      REMINDER_MODULE.tables,
      REMINDER_MODULE.after,
    ])
      expect(Object.isFrozen(part)).toBe(true);
  });

  test("should bring a new file to the package's version with its steps", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    expect(
      migrateModule(db, {
        name: REMINDER_MODULE.name,
        steps: REMINDER_MODULE.steps,
      })
    ).toEqual({ from: 0, to: REMINDER_SCHEMA_VERSION });
    expect(moduleSchemaVersion(db, "reminder")).toBe(REMINDER_SCHEMA_VERSION);
    db.close();
  });
});
