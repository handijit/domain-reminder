import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import type { TaskId } from "../../lib/index";
import {
  createSqliteReminderStore,
  createTaskService,
  migrateReminderSchema,
} from "../../lib/sqlite";
import { createMemoryReminderStore } from "../../lib/testing";
import { id } from "../support/setup";

const sqliteWorld = () => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  migrateReminderSchema(db);
  const context = createDataContext(db);
  const store = createSqliteReminderStore({ context });
  return { db, context, store };
};

describe("the synchronous task service", () => {
  test("writes tasks inside the engine's own transaction, rolled back with it", () => {
    const { db, context, store } = sqliteWorld();
    let changes = 0;
    const tasks = createTaskService({
      store,
      actor: () => "u1",
      now: () => "2026-11-10T09:00:00.000Z",
      onChange: () => {
        changes += 1;
      },
    });
    const task = context.transaction(() =>
      tasks.addTask({
        title: " Ara ",
        description: "Müşteri",
        target: { type: "party.account", id: id(1) },
        assigneeUserId: "u2",
        dueDate: "2026-11-09",
      })
    );
    expect(task).toMatchObject({
      title: "Ara",
      status: "open",
      createdBy: "u1",
      assigneeUserId: "u2",
      version: 1,
    });
    expect(() =>
      context.transaction(() => {
        tasks.addTask({ title: "Geri alınacak" });
        throw new Error("engine refused");
      })
    ).toThrow("engine refused");
    expect(tasks.listTasks().total).toBe(1);
    // "today" is the company's day: the task due yesterday is overdue.
    expect(tasks.listTasks({ overdue: true }).items.map((t) => t.id)).toEqual([
      task.id,
    ]);
    expect(changes).toBe(2);
    db.close();
  });

  test("the reminder service's rules: fields, result note, one open per record, versions", () => {
    const store = createMemoryReminderStore();
    const tasks = createTaskService({
      store,
      taskKinds: [
        { id: "complaint", resultNoteRequired: true },
        { id: "lead.call", singleOpen: true },
      ],
      timeZone: "Europe/Istanbul",
      texts: { errors: { titleRequired: "Başlık yok" } },
    });
    expect(() => tasks.addTask({ title: " " })).toThrow(
      expect.objectContaining({
        code: "INVALID",
        message: "Başlık yok",
        details: { reason: "titleRequired" },
      })
    );
    expect(() => tasks.addTask({ title: "A", kind: "Kötü" })).toThrow(
      expect.objectContaining({ details: { reason: "invalidKind" } })
    );
    const complaint = tasks.addTask({ title: "Şikâyet", kind: "complaint" });
    expect(complaint.createdBy).toBeNull();
    expect(() => tasks.completeTask(complaint.id, 1, "  ")).toThrow(
      expect.objectContaining({ details: { reason: "resultNoteRequired" } })
    );
    expect(tasks.getTask(complaint.id).status).toBe("open");
    expect(tasks.completeTask(complaint.id, 1, " Çözüldü ")).toMatchObject({
      status: "done",
      resultNote: "Çözüldü",
      version: 2,
    });
    expect(() => tasks.updateTask(complaint.id, 2, { title: "B" })).toThrow(
      expect.objectContaining({ code: "WRONG_STATUS" })
    );
    // Reopening is not refused by a closed task, and cancelling needs no note.
    const reopened = tasks.reopenTask(complaint.id, 2);
    expect(reopened).toMatchObject({ status: "open", closedAt: null });
    expect(tasks.cancelTask(complaint.id, 3).status).toBe("cancelled");

    const lead = { type: "opportunity.lead", id: id(7) };
    const first = tasks.addTask({
      title: "Ara",
      kind: "lead.call",
      target: lead,
    });
    expect(() =>
      tasks.addTask({ title: "Yine", kind: "lead.call", target: lead })
    ).toThrow(
      expect.objectContaining({
        code: "CONFLICT",
        details: { reason: "taskAlreadyOpen", taskId: first.id },
      })
    );
    const free = tasks.addTask({ title: "Ara", kind: "lead.call" });
    expect(() => tasks.updateTask(free.id, 1, { target: lead })).toThrow(
      expect.objectContaining({ code: "CONFLICT" })
    );
    const updated = tasks.updateTask(free.id, 1, {
      title: "Ara 2",
      description: "d",
      assigneeUserId: "",
      dueDate: "2026-12-01",
    });
    expect(updated).toMatchObject({
      title: "Ara 2",
      description: "d",
      assigneeUserId: null,
      dueDate: "2026-12-01",
      version: 2,
    });
    expect(tasks.updateTask(free.id, 2, { kind: "", target: lead }).kind).toBe(
      null
    );
    const other = tasks.addTask({ title: "Başka" });
    expect(tasks.updateTask(other.id, 1, { kind: "lead.call" }).kind).toBe(
      "lead.call"
    );
    expect(() => tasks.updateTask(free.id, 1, { title: "X" })).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    tasks.completeTask(first.id, 1);
    tasks.removeTask(first.id, 2);
    expect(() => tasks.getTask(first.id)).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" })
    );
    expect(() => tasks.removeTask(id(9) as TaskId, 1)).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" })
    );
    store.close();
  });

  test("refuses malformed or repeated kind definitions", () => {
    const store = createMemoryReminderStore();
    expect(() =>
      createTaskService({ store, taskKinds: [{ id: "Şikayet" }] })
    ).toThrow(/createTaskService: a task kind id/);
    expect(() =>
      createTaskService({ store, taskKinds: [{ id: "a" }, { id: "a" }] })
    ).toThrow(/createTaskService: two task kinds/);
    store.close();
  });
});
