import { describe, expect, test } from "vitest";

import type { ReminderTarget, TaskKindDefinition } from "../../lib/index";
import { createReminderService, TASK_RULE_ID } from "../../lib/index";
import { createMemoryReminderStore } from "../../lib/testing";
import { setup } from "../support/setup";

const KINDS: readonly TaskKindDefinition[] = [
  { id: "complaint", resultNoteRequired: true },
  { id: "feedback.call", resultNoteRequired: true },
  { id: "lead.call", singleOpen: true },
  { id: "follow-up" },
];

const lead = (n: number): ReminderTarget => ({
  type: "opportunity.lead",
  id: `0193a3c4-7e21-7a3b-9c4d-${String(n).padStart(12, "0")}`,
});

const withKinds = (options: Parameters<typeof setup>[0] = {}) =>
  setup({ rules: [], taskKinds: KINDS, ...options });

describe("task kinds (result note, one open task per record)", () => {
  test("a task keeps its kind; blank is none and a malformed kind is refused", async () => {
    const { service } = withKinds();
    const typed = await service.addTask({ title: "Ara", kind: "lead.call" });
    expect(typed.kind).toBe("lead.call");
    expect((await service.addTask({ title: "Boş", kind: " " })).kind).toBe(
      null
    );
    expect((await service.addTask({ title: "Yok", kind: null })).kind).toBe(
      null
    );
    expect((await service.addTask({ title: "Hiç" })).kind).toBe(null);
    // A kind no definition names has no rule but is kept.
    expect(
      (await service.addTask({ title: "Diğer", kind: "renewal" })).kind
    ).toBe("renewal");
    for (const kind of ["Şikayet", "a b", ".x", "k".repeat(65)]) {
      await expect(
        service.addTask({ title: "Ara", kind })
      ).rejects.toMatchObject({
        code: "INVALID",
        details: { reason: "invalidKind" },
        fields: [{ field: "kind" }],
      });
    }
    // 64 characters is the longest kind.
    expect(
      (await service.addTask({ title: "Uzun", kind: "k".repeat(64) })).kind
    ).toBe("k".repeat(64));
    const changed = await service.updateTask(typed.id, 1, {
      kind: "follow-up",
    });
    expect(changed).toMatchObject({ kind: "follow-up", version: 2 });
    expect(
      (await service.updateTask(typed.id, 2, { kind: "" })).kind
    ).toBeNull();
    await expect(
      service.updateTask(typed.id, 3, { kind: "Kötü" })
    ).rejects.toMatchObject({
      code: "INVALID",
      details: { reason: "invalidKind" },
    });
  });

  test("the service refuses malformed or repeated kind definitions", () => {
    const store = createMemoryReminderStore();
    expect(() =>
      createReminderService({ store, taskKinds: [{ id: "Şikayet" }] })
    ).toThrow(RangeError);
    expect(() =>
      createReminderService({
        store,
        taskKinds: [{ id: "complaint" }, { id: "complaint" }],
      })
    ).toThrow(/two task kinds/);
    store.close();
  });

  test("a kind that needs a result note is completed only with one; cancelling needs none", async () => {
    const { service } = withKinds();
    const complaint = await service.addTask({
      title: "Şikâyet: geç teslim",
      kind: "complaint",
    });
    for (const note of [undefined, "", "   "]) {
      await expect(
        service.completeTask(complaint.id, 1, note)
      ).rejects.toMatchObject({
        code: "INVALID",
        details: { reason: "resultNoteRequired" },
        fields: [{ field: "resultNote" }],
      });
    }
    expect((await service.getTask(complaint.id)).status).toBe("open");
    const done = await service.completeTask(
      complaint.id,
      1,
      " Parça hediye edildi "
    );
    expect(done).toMatchObject({
      status: "done",
      resultNote: "Parça hediye edildi",
    });
    const call = await service.addTask({
      title: "Memnuniyet araması",
      kind: "feedback.call",
    });
    expect((await service.cancelTask(call.id, 1)).status).toBe("cancelled");
    const free = await service.addTask({
      title: "Takip",
      kind: "follow-up",
    });
    expect((await service.completeTask(free.id, 1)).status).toBe("done");
    const untyped = await service.addTask({ title: "Türsüz" });
    expect((await service.completeTask(untyped.id, 1)).status).toBe("done");
  });

  test("regression: marking the reminder of a task that needs a note done is refused, the task stays open", async () => {
    const { service, idOf } = withKinds({ tasks: true });
    const task = await service.addTask({
      title: "Şikâyet",
      kind: "complaint",
      dueDate: "2026-11-12",
    });
    const id = idOf(task.id, TASK_RULE_ID);
    await expect(service.done(id)).rejects.toMatchObject({
      code: "INVALID",
      details: { reason: "resultNoteRequired" },
    });
    expect((await service.getTask(task.id)).status).toBe("open");
    expect((await service.get(id)).status).toBe("open");
    const free = await service.addTask({
      title: "Takip",
      kind: "follow-up",
      dueDate: "2026-11-12",
    });
    await service.done(idOf(free.id, TASK_RULE_ID));
    expect((await service.getTask(free.id)).status).toBe("done");
  });

  test("a single-open kind keeps one open task per record", async () => {
    const { service } = withKinds();
    const first = await service.addTask({
      title: "Adayı ara",
      kind: "lead.call",
      target: lead(1),
      dueDate: "2026-11-13",
    });
    const refusal = service.addTask({
      title: "Adayı yine ara",
      kind: "lead.call",
      target: lead(1),
    });
    await expect(refusal).rejects.toMatchObject({
      code: "CONFLICT",
      fields: [{ field: "kind" }],
      details: { reason: "taskAlreadyOpen", taskId: first.id },
    });
    // Another record, another kind, or a kind without the rule are free.
    await service.addTask({
      title: "Öteki",
      kind: "lead.call",
      target: lead(2),
    });
    await service.addTask({
      title: "Takip",
      kind: "follow-up",
      target: lead(1),
    });
    await service.addTask({
      title: "Takip 2",
      kind: "follow-up",
      target: lead(1),
    });
    await service.addTask({ title: "Türsüz", target: lead(1) });
    // Its own fields change freely, and closing it frees the record.
    const moved = await service.updateTask(first.id, 1, {
      dueDate: "2026-11-20",
      target: lead(1),
    });
    expect(moved.version).toBe(2);
    await service.completeTask(first.id, 2, "Ulaşıldı");
    const next = await service.addTask({
      title: "Sonraki arama",
      kind: "lead.call",
      target: lead(1),
      dueDate: "2026-11-27",
    });
    // Reopening the closed one next to the open one is refused.
    await expect(service.reopenTask(first.id, 3)).rejects.toMatchObject({
      code: "CONFLICT",
      details: { reason: "taskAlreadyOpen", taskId: next.id },
    });
    // Moving another lead's task onto this record, or a task into the kind, is refused.
    const other = (
      await service.listTasks({ kind: "lead.call", target: lead(2) })
    ).items[0];
    await expect(
      service.updateTask(other?.id as never, 1, { target: lead(1) })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      details: { reason: "taskAlreadyOpen" },
    });
    const plain = (
      await service.listTasks({ kind: "follow-up", target: lead(1) })
    ).items[0];
    await expect(
      service.updateTask(plain?.id as never, 1, { kind: "lead.call" })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      details: { reason: "taskAlreadyOpen" },
    });
    // A cancelled or deleted one does not count.
    await service.cancelTask(next.id, 1);
    expect((await service.reopenTask(first.id, 3)).status).toBe("open");
    const reopened = await service.getTask(first.id);
    await service.removeTask(first.id, reopened.version);
    expect(
      (
        await service.addTask({
          title: "Yeni arama",
          kind: "lead.call",
          target: lead(1),
        })
      ).status
    ).toBe("open");
  });

  test("tasks about no record count as one record for a single-open kind", async () => {
    const { service } = withKinds();
    await service.addTask({ title: "Genel arama", kind: "lead.call" });
    await expect(
      service.addTask({ title: "Genel arama 2", kind: "lead.call" })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      details: { reason: "taskAlreadyOpen" },
    });
    expect(
      (
        await service.addTask({
          title: "Kayıtlı",
          kind: "lead.call",
          target: lead(3),
        })
      ).kind
    ).toBe("lead.call");
  });

  test("the list filters by kind, by no kind, by no record and by overdue", async () => {
    const { service, clock } = withKinds({
      start: "2026-11-12T23:30:00+03:00",
    });
    await service.addTask({
      title: "Dün",
      kind: "complaint",
      dueDate: "2026-11-11",
    });
    await service.addTask({
      title: "Bugün",
      kind: "complaint",
      dueDate: "2026-11-12",
      target: lead(1),
    });
    await service.addTask({ title: "Yarın", dueDate: "2026-11-13" });
    const closed = await service.addTask({
      title: "Kapalı geçmiş",
      kind: "follow-up",
      dueDate: "2026-11-01",
    });
    await service.completeTask(closed.id, 1);
    await service.addTask({ title: "Tarihsiz", kind: "follow-up" });
    const titles = async (query: Parameters<typeof service.listTasks>[0]) =>
      (await service.listTasks(query)).items.map((task) => task.title);
    expect(await titles({ kind: "complaint" })).toEqual(["Dün", "Bugün"]);
    expect(await titles({ kind: null })).toEqual(["Yarın"]);
    expect(await titles({ target: null, kind: "complaint" })).toEqual(["Dün"]);
    // 23:30 in Istanbul is 20:30 UTC: today is still the 12th, so only yesterday's is overdue,
    // and a closed task never is.
    expect(await titles({ overdue: true })).toEqual(["Dün"]);
    expect(await titles({ overdue: true, status: "all" })).toEqual(["Dün"]);
    expect((await service.listTasks({ overdue: true })).total).toBe(1);
    // Past midnight in Istanbul (21:00 UTC) the 12th's task is overdue too.
    clock.set("2026-11-13T00:00:00+03:00");
    expect(await titles({ overdue: true })).toEqual(["Dün", "Bugün"]);
    expect(await titles({ dueBefore: "2026-11-12", status: "all" })).toEqual([
      "Kapalı geçmiş",
      "Dün",
    ]);
    await expect(service.listTasks({ kind: "Kötü" })).rejects.toThrow(
      RangeError
    );
  });
});
