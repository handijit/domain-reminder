import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import type { ReminderId, TaskId } from "../../lib/index";
import {
  createSqliteReminderStore,
  migrateReminderSchema,
  REMINDER_SCHEMA_VERSION,
  REMINDER_TABLES,
  reminderSchemaVersion,
} from "../../lib/sqlite";
import { createMemoryReminderStore } from "../../lib/testing";
import { id, setup } from "../support/setup";

describe("the SQLite store", () => {
  test("one schema step, idempotent, with the prefixed tables", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    expect(reminderSchemaVersion(db)).toBe(0);
    expect(
      migrateReminderSchema(db, { transaction: (work) => work() })
    ).toEqual({ from: 0, to: 1 });
    expect(migrateReminderSchema(db)).toEqual({ from: 1, to: 1 });
    expect(REMINDER_SCHEMA_VERSION).toBe(1);
    expect(Object.values(REMINDER_TABLES).map((table) => table.name)).toEqual([
      "reminder_rule",
      "reminder_decision",
      "reminder_manual",
      "reminder_task",
      "reminder_item",
      "reminder_state",
      "reminder_schema",
    ]);
    const store = createSqliteReminderStore({ context: createDataContext(db) });
    store.writeState("a", "1");
    store.writeState("a", "2");
    expect(store.readState("a")).toBe("2");
    store.writeState("a", null);
    expect(store.readState("a")).toBeNull();
    expect(store.getTask(id(1) as TaskId)).toBeNull();
    expect(store.getManual(id(1) as never)).toBeNull();
    db.close();
  });

  test("rule settings keep one keyed row per rule", () => {
    const store = createMemoryReminderStore({ actor: () => "u1" });
    store.saveRuleSettings({
      ruleId: "a",
      enabled: null,
      offsets: null,
      desktop: null,
      outbound: null,
    });
    expect(store.ruleSettings()).toEqual([]);
    store.saveRuleSettings({
      ruleId: "a",
      enabled: null,
      offsets: null,
      desktop: false,
      outbound: null,
    });
    store.saveRuleSettings({
      ruleId: "b",
      enabled: null,
      offsets: null,
      desktop: null,
      outbound: true,
    });
    expect(store.ruleSettings()).toEqual([
      {
        ruleId: "a",
        enabled: null,
        offsets: null,
        desktop: false,
        outbound: null,
      },
      {
        ruleId: "b",
        enabled: null,
        offsets: null,
        desktop: null,
        outbound: true,
      },
    ]);
    store.saveRuleSettings({
      ruleId: "a",
      enabled: null,
      offsets: null,
      desktop: null,
      outbound: null,
    });
    expect(store.ruleSettings().map((row) => row.ruleId)).toEqual(["b"]);
    expect(
      store.db
        .prepare("SELECT COUNT(*) AS n FROM reminder_rule WHERE rule_id = 'a'")
        .get()
    ).toEqual({ n: 1 });
    store.close();
  });

  test("a decision taken back and made again keeps its keyed id", () => {
    const store = createMemoryReminderStore();
    const write = {
      ruleId: "r",
      key: "k",
      dueDay: null,
      stage: "threshold",
      snoozedUntil: null,
      closedAt: null,
    };
    store.apply({ decisions: [{ ...write, status: "open", note: "" }] });
    expect(store.decisions("r")).toEqual([]);
    store.apply({ decisions: [{ ...write, status: "done", note: "" }] });
    const first = store.decisions("r")[0];
    store.apply({ decisions: [{ ...write, status: "open", note: "" }] });
    expect(store.decisions("r")).toEqual([]);
    store.apply({ decisions: [{ ...write, status: "snoozed", note: "n" }] });
    expect(store.decisions("r")).toMatchObject([
      { id: first?.id, status: "snoozed", note: "n" },
    ]);
    store.close();
  });

  test("inbox rows: patches, searches, views and a damaged JSON value", async () => {
    const { service, store, found, clock } = setup();
    found.critical = [
      { key: "a", title: "Şişe", target: { type: "stock.product", id: id(1) } },
      { key: "b", title: "Kapak" },
    ];
    await service.run();
    const [rowA] = store.rows();
    expect(
      (await service.list({ view: "due", search: "sise" })).items.map(
        (row) => row.key
      )
    ).toEqual(["a"]);
    expect(
      (
        await service.list({
          view: "all",
          target: { type: "stock.product", id: id(1) },
        })
      ).total
    ).toBe(1);
    await service.edit(rowA?.id as ReminderId, { note: "camdan" });
    expect((await service.list({ view: "due", search: "CAM" })).total).toBe(1);
    await service.snooze(rowA?.id as ReminderId, "2026-11-13T00:00:00.000Z");
    expect((await service.list({ view: "snoozed" })).total).toBe(1);
    expect(() =>
      store.apply({
        updates: [{ id: rowA?.id as ReminderId, patch: { nope: 1 } as never }],
      })
    ).toThrow(TypeError);
    store.apply({ updates: [{ id: rowA?.id as ReminderId, patch: {} }] });
    store.apply({
      updates: [{ id: id(99) as ReminderId, patch: { title: "x" } }],
    });
    store.db
      .prepare("UPDATE reminder_item SET data = '{bad', recurrence = 'x'")
      .run();
    expect(store.rows()[0]).toMatchObject({ data: {}, recurrence: null });
    clock.advance(1);
  });

  test("task filters", async () => {
    const { service } = setup({ rules: [] });
    const target = { type: "workorder.work_order", id: id(4) };
    await service.addTask({
      title: "Şikâyet",
      kind: "complaint",
      target,
      assigneeUserId: "u1",
      dueDate: "2026-11-10",
    });
    await service.addTask({ title: "Serbest", dueDate: "2026-11-20" });
    await service.addTask({ title: "Tarihsiz" });
    const titles = async (query: Parameters<typeof service.listTasks>[0]) =>
      (await service.listTasks(query)).items.map((task) => task.title);
    expect(await titles({})).toEqual(["Şikâyet", "Serbest", "Tarihsiz"]);
    expect(await titles({ assigneeUserId: "u1" })).toEqual(["Şikâyet"]);
    expect(await titles({ assigneeUserId: null })).toEqual([
      "Serbest",
      "Tarihsiz",
    ]);
    expect(await titles({ target })).toEqual(["Şikâyet"]);
    expect(await titles({ target: null })).toEqual(["Serbest", "Tarihsiz"]);
    expect(await titles({ kind: null })).toEqual(["Serbest", "Tarihsiz"]);
    expect(await titles({ kind: "complaint" })).toEqual(["Şikâyet"]);
    expect(await titles({ overdue: true })).toEqual(["Şikâyet"]);
    expect(await titles({ search: "sikayet" })).toEqual(["Şikâyet"]);
    expect(await titles({ status: "all", limit: 1, offset: 1 })).toEqual([
      "Serbest",
    ]);
    expect((await service.listTasks({ status: "done" })).total).toBe(0);
  });
});
