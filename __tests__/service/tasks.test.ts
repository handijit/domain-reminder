import { describe, expect, test } from "vitest";

import { createReminderService, ruleView, TASK_RULE_ID } from "../../lib/index";
import { createMemoryReminderStore } from "../../lib/testing";
import { id, setup } from "../support/setup";

const DAY = 86_400_000;

describe("tasks", () => {
  test("the built-in task rule reminds of due dates with its options", async () => {
    const { service, idOf } = setup({
      rules: [],
      tasks: { offsets: [2], group: "İş", severity: "warning" },
    });
    expect((await service.rules())[0]).toMatchObject({
      id: TASK_RULE_ID,
      group: "İş",
      offsets: [2],
      severity: "warning",
    });
    const task = await service.addTask({
      title: "Ara",
      description: "Müşteri",
      target: { type: "party.account", id: id(1) },
      dueDate: "2026-11-14",
      assigneeUserId: "",
    });
    expect(task).toMatchObject({
      assigneeUserId: null,
      status: "open",
      kind: null,
      version: 1,
    });
    expect(await service.get(idOf(task.id, TASK_RULE_ID))).toMatchObject({
      detail: "Müşteri",
      target: { type: "party.account" },
      severity: "warning",
    });
    const plain = setup({ rules: [], tasks: true });
    const t2 = await plain.service.addTask({
      title: "B",
      dueDate: "2026-11-12",
      assigneeUserId: "u1",
    });
    expect(
      (await plain.service.get(plain.idOf(t2.id, TASK_RULE_ID))).detail
    ).toBe("");
  });

  test("updating, closing, reopening and removing under the optimistic lock", async () => {
    const { service, clock } = setup({ rules: [], actor: () => "u9" });
    await expect(
      service.addTask({ title: "A", dueDate: "2026-02-30" })
    ).rejects.toMatchObject({ details: { reason: "invalidDate" } });
    const task = await service.addTask({ title: "A" });
    expect(task.createdBy).toBe("u9");
    const updated = await service.updateTask(task.id, 1, {
      title: "B",
      description: "d",
      assigneeUserId: "",
      dueDate: null,
      target: null,
      kind: "follow-up",
    });
    expect(updated).toMatchObject({
      title: "B",
      description: "d",
      version: 2,
      kind: "follow-up",
    });
    expect(
      (await service.updateTask(task.id, 2, { assigneeUserId: "u2" }))
        .assigneeUserId
    ).toBe("u2");
    await expect(
      service.updateTask(task.id, 1, { title: "C" })
    ).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    clock.advance(DAY);
    const done = await service.completeTask(task.id, 3, " sonuç ");
    expect(done).toMatchObject({
      status: "done",
      resultNote: "sonuç",
      closedAt: clock.now(),
    });
    await expect(
      service.updateTask(task.id, 4, { title: "D" })
    ).rejects.toMatchObject({
      code: "WRONG_STATUS",
      details: { reason: "taskClosed" },
    });
    expect((await service.reopenTask(task.id, 4)).status).toBe("open");
    expect((await service.cancelTask(task.id, 5)).status).toBe("cancelled");
    await service.removeTask(task.id, 6);
    await expect(service.getTask(task.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
      details: { reason: "taskNotFound" },
    });
    await expect(service.removeTask(task.id, 7)).rejects.toMatchObject({
      details: { reason: "taskNotFound" },
    });
    expect((await service.listTasks({ status: "all" })).total).toBe(0);
  });

  test("the result note is required for a typed task (E17), cancelling needs none", async () => {
    const { service, idOf } = setup({
      rules: [],
      tasks: true,
      taskKinds: [{ id: "feedback.complaint", resultNoteRequired: true }],
    });
    const complaint = await service.addTask({
      title: "Şikâyet",
      kind: "feedback.complaint",
      dueDate: "2026-11-12",
    });
    await expect(service.completeTask(complaint.id, 1)).rejects.toMatchObject({
      code: "INVALID",
      details: { reason: "resultNoteRequired" },
      fields: [
        {
          field: "resultNote",
          message: "Bu türdeki görevi tamamlamak için bir sonuç notu yazın.",
        },
      ],
    });
    await expect(
      service.completeTask(complaint.id, 1, "   ")
    ).rejects.toMatchObject({ details: { reason: "resultNoteRequired" } });
    await expect(
      service.done(idOf(complaint.id, TASK_RULE_ID))
    ).rejects.toMatchObject({ details: { reason: "resultNoteRequired" } });
    expect(
      (await service.completeTask(complaint.id, 1, "Parça değişti")).resultNote
    ).toBe("Parça değişti");
    const call = await service.addTask({
      title: "Ara",
      kind: "feedback.complaint",
    });
    expect((await service.cancelTask(call.id, 1)).status).toBe("cancelled");
  });

  test("a rule that can send is off until the user turns it on", () => {
    expect(
      ruleView({
        id: "a",
        title: "A",
        kind: "date",
        source: "s",
        compose: () => null,
      }).outbound
    ).toBe(false);
  });

  test("the defaults: no logger, no clock, the default time zone", async () => {
    const store = createMemoryReminderStore();
    const service = createReminderService({
      store,
      rules: [{ id: "a", title: "A", kind: "threshold", source: "s" }],
      sources: {
        s: () => {
          throw new Error("x");
        },
      },
    });
    expect((await service.run()).failed).toHaveLength(1);
    store.close();
  });
});
