import { describe, expect, test, vi } from "vitest";

import type { ReminderStore } from "../../lib/index";
import { createReminderService, isReminderError } from "../../lib/index";
import { createMemoryReminderStore } from "../../lib/testing";
import { id, setup } from "../support/setup";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("the rule engine on the inbox", () => {
  test("a date rule's stages notify once each, a gone candidate resolves", async () => {
    const { service, clock, notifier, found, idOf } = setup();
    found.expiry = [
      { key: "lot:1", title: "Süt", detail: "Raf 3", dueDay: "2026-11-19" },
    ];
    const report = await service.run();
    expect(report).toMatchObject({
      evaluated: ["stock.expiry", "stock.critical"],
      inserted: 1,
      notified: 1,
    });
    expect(notifier.shown.slice(0, 1)).toMatchObject([
      {
        kind: "reminder",
        title: "Süt",
        body: "7 gün kaldı · Raf 3 · Son kullanma tarihi",
        severity: "info",
      },
    ]);
    // Fresh evaluation is reused within 15 minutes; a new stage notifies again.
    expect((await service.run()).evaluated).toEqual([]);
    clock.advance(7 * DAY);
    await service.run();
    expect(
      notifier.shown.filter((item) => item.kind === "reminder").at(-1)
    ).toMatchObject({
      body: "Bugün · Raf 3 · Son kullanma tarihi",
      severity: "warning",
    });
    found.expiry = [];
    const resolved = await service.run({ evaluate: ["stock.expiry"] });
    expect(resolved.resolved).toBe(1);
    expect((await service.get(idOf("lot:1", "stock.expiry"))).status).toBe(
      "resolved"
    );
    await expect(service.run({ evaluate: ["nope"] })).rejects.toThrow(
      RangeError
    );
  });

  test("many new reminders make one summary; a failing source changes nothing", async () => {
    const { service, notifier, found, logger } = setup();
    found.critical = Array.from({ length: 5 }, (_, n) => ({
      key: `p${String(n)}`,
      title: `Ürün ${String(n)}`,
      severity: n === 0 ? ("critical" as const) : undefined,
    }));
    await service.run();
    expect(notifier.shown.slice(0, 1)).toMatchObject([
      {
        kind: "summary",
        title: "5 yeni hatırlatma",
        body: "Ürün 0, Ürün 1, Ürün 2 ve 2 hatırlatma daha",
        severity: "critical",
      },
    ]);
    Object.defineProperty(found, "critical", {
      get: () => {
        throw new Error("db");
      },
    });
    const report = await service.run({ evaluate: "all" });
    expect(report.failed).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "“Kritik stok” kuralı denetlenemedi; bir sonraki denetimde yeniden denenecek.",
      expect.anything()
    );
    expect((await service.counts()).due).toBe(5);
  });

  test("decisions: snooze, done, reopen and a note travel as records", async () => {
    const { service, store, clock, found, idOf } = setup();
    found.critical = [{ key: "p", title: "Ürün" }];
    await service.run();
    const rowId = idOf("p", "stock.critical");
    await expect(service.snooze(rowId, clock.now())).rejects.toThrow(
      RangeError
    );
    const snoozed = await service.snooze(rowId, "2026-11-12T08:00:00.000Z");
    expect(snoozed.status).toBe("snoozed");
    expect(store.decisions("stock.critical")).toMatchObject([
      { status: "snoozed" },
    ]);
    clock.advance(2 * HOUR);
    await service.run();
    expect((await service.get(rowId)).status).toBe("open");
    await service.edit(rowId, { note: " bakıldı " });
    expect(store.decisions("stock.critical")).toMatchObject([
      { note: "bakıldı" },
    ]);
    expect((await service.done(rowId)).status).toBe("done");
    expect((await service.reopen(rowId)).status).toBe("open");
    await expect(service.edit(rowId, { title: "X" })).rejects.toMatchObject({
      code: "BLOCKED",
      details: { reason: "notOwn" },
    });
    await expect(service.remove(rowId)).rejects.toMatchObject({
      details: { reason: "notOwn" },
    });
    await expect(service.get(id(999) as never)).rejects.toSatisfy(
      isReminderError
    );
    // A resolved row's note reopens the decision as open.
    found.critical = [];
    await service.run({ evaluate: "all" });
    await service.edit(rowId, { note: "son" });
    expect(store.decisions("stock.critical")).toMatchObject([
      { status: "open", note: "son" },
    ]);
    await service.done(rowId);
    await service.edit(rowId, { note: "x" });
    expect(store.decisions("stock.critical")).toMatchObject([
      { status: "done" },
    ]);
  });

  test("the user's own reminder: add, edit, repeat, snooze, done, remove", async () => {
    const { service, store, clock, notifier } = setup();
    await expect(
      service.add({ title: " ", dueAt: clock.now() })
    ).rejects.toMatchObject({
      code: "INVALID",
      details: { reason: "titleRequired" },
      fields: [{ field: "title" }],
    });
    await expect(
      service.add({ title: "A", dueAt: "yarın" })
    ).rejects.toMatchObject({ details: { reason: "dueRequired" } });
    await expect(
      service.add({ title: "A", dueAt: clock.now(), repeat: "x" as never })
    ).rejects.toThrow(TypeError);
    await expect(
      service.add({
        title: "A",
        dueAt: clock.now(),
        repeat: { frequency: "weekly", weekdays: [] },
      })
    ).rejects.toThrow(RangeError);
    const added = await service.add({
      title: " Ara ",
      note: " n ",
      dueAt: "2026-11-12T06:30:00.000Z",
      repeat: { frequency: "weekly", time: "11:00" } as never,
      target: { type: "party.account", id: id(1) },
      severity: "warning",
    });
    expect(added).toMatchObject({
      ruleId: "",
      title: "Ara",
      note: "n",
      recurrence: { schema: 1, frequency: "weekly", start: "2026-11-12" },
    });
    expect(added.recurrence).not.toHaveProperty("time");
    await service.run();
    expect(notifier.shown.slice(0, 1)).toMatchObject([
      { title: "Ara", body: "Süresi geçti · Kendi hatırlatmam" },
    ]);
    const next = await service.done(added.id);
    expect(next).toMatchObject({
      status: "open",
      dueAt: "2026-11-19T06:30:00.000Z",
      notifiedStage: null,
    });
    const edited = await service.edit(added.id, {
      title: "Ara 2",
      dueAt: "2026-11-20T06:30:00.000Z",
      repeat: null,
      note: "m",
    });
    expect(edited).toMatchObject({
      title: "Ara 2",
      recurrence: null,
      note: "m",
    });
    expect(
      (await service.edit(added.id, { repeat: { frequency: "daily" } }))
        .recurrence
    ).toMatchObject({ start: "2026-11-20" });
    expect((await service.edit(added.id, { note: "only" })).note).toBe("only");
    await service.snooze(added.id, "2026-11-21T00:00:00.000Z");
    expect(store.manuals()[0]?.status).toBe("snoozed");
    await service.reopen(added.id);
    // A repetition that has ended closes the reminder.
    const once = await service.add({
      title: "Bir kez",
      dueAt: "2026-11-12T06:00:00.000Z",
      repeat: { frequency: "daily", end: { count: 1 } },
    });
    expect((await service.done(once.id)).status).toBe("done");
    const plain = await service.add({
      title: "Düz",
      dueAt: "2026-11-13T06:00:00.000Z",
    });
    expect((await service.done(plain.id)).status).toBe("done");
    await service.remove(plain.id);
    await expect(service.get(plain.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    // A manual removed elsewhere: its row is orphaned until the next run.
    store.db
      .prepare(
        "UPDATE reminder_manual SET deleted_at = updated_at WHERE id = ?"
      )
      .run(once.key);
    await expect(service.done(once.id)).rejects.toMatchObject({
      details: { reason: "notFound" },
    });
    const report = await service.run();
    expect(report.updated).toBeGreaterThan(0);
    await expect(
      service.add({
        title: "A",
        dueAt: clock.now(),
        target: { type: "x", id: "1" },
      })
    ).rejects.toMatchObject({ details: { reason: "invalidTarget" } });
  });

  test("an own reminder synced from another computer reaches the inbox", async () => {
    const { service, store, clock } = setup();
    const other = createReminderService({ store, now: clock.now });
    const added = await other.add({
      title: "Uzak",
      dueAt: "2026-11-13T06:00:00.000Z",
    });
    store.db.prepare("DELETE FROM reminder_item").run();
    expect((await service.run()).inserted).toBe(1);
    expect((await service.list({ view: "upcoming" })).items[0]).toMatchObject({
      key: added.key,
    });
    expect((await service.run()).updated).toBe(0);
  });

  test("rules and settings", async () => {
    const { service, found } = setup();
    found.expiry = [{ key: "a", title: "A", dueDay: "2026-11-20" }];
    expect((await service.rules()).map((rule) => rule.id)).toEqual([
      "stock.expiry",
      "stock.critical",
    ]);
    await expect(service.setRule("nope", {})).rejects.toThrow(RangeError);
    await expect(
      service.setRule("stock.expiry", { offsets: [-1] })
    ).rejects.toThrow(RangeError);
    expect(
      await service.setRule("stock.expiry", { offsets: [10] })
    ).toMatchObject({ offsets: [10] });
    expect((await service.counts()).due).toBe(1);
    expect(
      await service.setRule("stock.expiry", { enabled: false })
    ).toMatchObject({ enabled: false, offsets: [10] });
    expect((await service.counts()).due).toBe(0);
    expect(
      await service.setRule("stock.expiry", { enabled: null, offsets: null })
    ).toMatchObject({ enabled: true, offsets: [30, 7, 0] });
    expect(await service.setSettings({ notifyTime: "08:00" })).toMatchObject({
      notifyTime: "08:00",
    });
    await expect(service.setSettings({ notifyTime: "8" })).rejects.toThrow(
      RangeError
    );
    expect((await service.settings()).notifyTime).toBe("08:00");
  });

  test("the service checks its options", () => {
    const store = createMemoryReminderStore();
    expect(() =>
      createReminderService({
        store,
        rules: [{ id: "a", title: "A", kind: "date", source: "missing" }],
      })
    ).toThrow(/needs the source/);
    expect(() => createReminderService({ store, evaluateEveryMs: 0 })).toThrow(
      RangeError
    );
    expect(() =>
      createReminderService({ store, taskKinds: [{ id: "Bad" }] })
    ).toThrow(RangeError);
    expect(() =>
      createReminderService({ store, taskKinds: [{ id: "a" }, { id: "a" }] })
    ).toThrow(/two task kinds/);
    store.close();
  });
});

describe("delivery", () => {
  test("outbound messages go through the add-on's sender once per stage, phones as E.164", async () => {
    const sms = vi.fn(
      ({ reminder }: { reminder: { key: string; title: string } }) => {
        if (reminder.key === "none") return null;
        if (reminder.key === "bad-phone")
          return { channel: "sms" as const, to: "123", text: "x" };
        if (reminder.key === "bad-party")
          return {
            channel: "sms" as const,
            to: "0532 123 45 67",
            text: "x",
            partyType: "Cari",
            partyId: "1",
          };
        if (reminder.key === "expired")
          return {
            channel: "email" as const,
            to: "a@b.co",
            text: "x",
            validUntil: "2026-11-01T00:00:00.000Z",
          };
        if (reminder.key === "bad-valid")
          return {
            channel: "email" as const,
            to: "a@b.co",
            text: "x",
            validUntil: "yarın",
          };
        return {
          channel: "whatsapp" as const,
          to: "0 (532) 123 45 67",
          text: reminder.title,
          partyType: "party.contact",
          partyId: id(7),
          sourceType:
            reminder.key === "own-source" ? "workorder.work_order" : "",
          sourceId: reminder.key === "own-source" ? id(8) : null,
        } as never;
      }
    );
    const { service, sender, found, clock } = setup({
      rules: [
        {
          id: "pay",
          title: "Ödeme",
          kind: "date",
          source: "expiry",
          offsets: [3, 0],
          compose: sms,
          outboundByDefault: true,
        },
      ],
    });
    found.expiry = [
      "ok",
      "own-source",
      "none",
      "bad-phone",
      "bad-party",
      "expired",
      "bad-valid",
    ].map((key) => ({
      key,
      title: key,
      dueDay: "2026-11-13",
      ...(key === "ok" ? { target: { type: "party.account", id: id(9) } } : {}),
    }));
    const report = await service.run();
    expect(report.sent).toBe(2);
    expect(sender.sent).toMatchObject([
      {
        channel: "whatsapp",
        to: "+905321234567",
        partyType: "party.contact",
        sourceType: "party.account",
        sourceId: id(9),
        validUntil: "2026-11-13T20:59:59.999Z",
        idempotencyKey: "reminder:pay:ok:d3:2026-11-13",
      },
      { sourceType: "workorder.work_order", sourceId: id(8) },
    ]);
    expect(sender.sent[1]).not.toHaveProperty("validUntil", undefined);
    const rows = (await service.list({ view: "all" })).items;
    const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
    expect(byKey.none).toMatchObject({
      outboundStatus: null,
      outboundStage: "d3",
    });
    expect(byKey["bad-phone"]).toMatchObject({ outboundStatus: "failed" });
    expect(byKey["bad-phone"]?.outboundError).toMatch(
      /^Mesaj gönderim kuyruğuna alınamadı: rule pay: to must be a Turkish phone number/
    );
    expect(byKey["bad-party"]?.outboundError).toMatch(/partyType and partyId/);
    expect(byKey.expired).toMatchObject({
      outboundStatus: "skipped",
      outboundError: "Mesajın geçerlilik süresi dolduğu için gönderilmedi.",
    });
    expect(byKey["bad-valid"]?.outboundError).toMatch(/validUntil/);
    // The same stage does not send again; an answer of the add-on is kept.
    clock.advance(DAY);
    sender.answer({ status: "skipped", reason: "Eklenti kapalı" });
    await service.run();
    expect(byKey.ok && (await service.get(byKey.ok.id))).toMatchObject({
      outboundStatus: "skipped",
      outboundError: "Eklenti kapalı",
      outboundStage: "d0",
    });
  });

  test("the daily digest comes once a day on the desktop and is mailed to nobody", async () => {
    const { service, clock, notifier, sender, found } = setup({
      start: "2026-11-12T05:00:00.000Z",
    });
    expect((await service.run()).digest).toBe(false);
    clock.set("2026-11-12T05:31:00.000Z");
    expect((await service.run()).digest).toBe(true);
    expect(notifier.shown).toEqual([]);
    found.critical = [{ key: "p", title: "Ürün", severity: "critical" }];
    clock.advance(DAY);
    const report = await service.run();
    expect(report).toMatchObject({ digest: true, sent: 0 });
    expect(notifier.shown.map((item) => item.kind)).toEqual([
      "reminder",
      "digest",
    ]);
    expect(notifier.shown[1]).toMatchObject({
      title: "Günlük hatırlatma özeti",
      body: "Bekleyen: 1",
      severity: "critical",
    });
    // Ek A: the digest is never handed to the message add-on.
    expect(sender.sent).toEqual([]);
    await service.setSettings({ desktop: false });
    clock.advance(DAY);
    await service.run();
    expect(notifier.shown).toHaveLength(2);
    expect((await service.digest()).isEmpty).toBe(false);
  });

  test("closed rows are purged after the kept days; notifier failures are logged", async () => {
    const { service, clock, notifier, found, logger } = setup();
    found.critical = [{ key: "p", title: "Ürün" }];
    notifier.fail(new Error("kapalı"));
    await service.run();
    expect(logger.warn).toHaveBeenCalledWith("A desktop notification failed", {
      error: "kapalı",
    });
    found.critical = [];
    await service.run({ evaluate: "all" });
    await service.setSettings({ keepClosedDays: 1 });
    clock.advance(2 * DAY);
    expect((await service.run()).purged).toBe(1);
  });

  test("a listener that throws is logged; unsubscribed listeners hear nothing", async () => {
    const { service, logger, clock } = setup();
    const heard = vi.fn();
    const off = service.subscribe(heard);
    service.subscribe(() => {
      throw "boom";
    });
    await service.add({ title: "A", dueAt: clock.now() });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith("A reminder listener failed", {
      error: "boom",
    });
    off();
    await service.add({ title: "B", dueAt: clock.now() });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  test("a service over an asynchronous store (another process) and the defaults", async () => {
    const memory = createMemoryReminderStore();
    const store = Object.fromEntries(
      Object.entries(memory).map(([name, method]) => [
        name,
        typeof method === "function"
          ? async (...args: unknown[]) =>
              (method as (...a: unknown[]) => unknown)(...args)
          : method,
      ])
    ) as unknown as ReminderStore;
    const service = createReminderService({
      store,
      rules: [
        {
          id: "r",
          title: "R",
          kind: "recurring",
          recurrence: { schema: 1, frequency: "daily", start: "2020-01-01" },
        },
      ],
    });
    const report = await service.run();
    expect(report.inserted).toBe(1);
    expect(await service.list({ view: "due" })).toMatchObject({ total: 1 });
    memory.close();
  });
});

describe("delivery details", () => {
  test("a summary without more, a threshold message, an overdue message without a default validity", async () => {
    const { service, sender, notifier, found } = setup({
      rules: [
        {
          id: "t",
          title: "T",
          kind: "threshold",
          source: "critical",
          compose: () => ({ channel: "email", to: "a@b.co", text: "t" }),
          outboundByDefault: true,
        },
        {
          id: "d",
          title: "D",
          kind: "date",
          source: "expiry",
          compose: () => ({ channel: "email", to: "a@b.co", text: "d" }),
          outboundByDefault: true,
        },
      ],
    });
    await service.setSettings({ groupAbove: 2, digest: false });
    found.critical = [{ key: "a", title: "A" }];
    found.expiry = [
      { key: "late", title: "Late", dueDay: "2026-11-01" },
      { key: "late2", title: "Late 2", dueDay: "2026-11-02" },
    ];
    await service.run();
    expect(notifier.shown).toMatchObject([
      { kind: "summary", body: "Late, Late 2, A" },
    ]);
    expect(sender.sent.map((item) => item.validUntil)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(sender.sent[0]).not.toHaveProperty("sourceType");
    // A changed candidate updates its row's text, severity, target and data.
    found.critical = [
      {
        key: "a",
        title: "A2",
        detail: "x",
        severity: "critical",
        target: { type: "party.account", id: id(3) },
        vars: { n: 1 },
      },
    ];
    await service.run({ evaluate: ["t"] });
    expect(
      (await service.list({ view: "due", ruleId: "t" })).items[0]
    ).toMatchObject({
      title: "A2",
      detail: "x",
      severity: "critical",
      data: { vars: { n: 1 } },
    });
  });

  test("schedule refuses a phone that is not Turkish and keeps E.164", async () => {
    const { service } = setup({
      rules: [],
      gate: { fire: () => ({ status: "queued" }) },
    });
    await expect(
      service.schedule({
        topic: "a",
        key: "k",
        delayMinutes: 1,
        title: "T",
        recipient: { phone: "12" },
      })
    ).rejects.toThrow(TypeError);
    const row = await service.schedule({
      topic: "a",
      key: "k",
      delayMinutes: 1,
      title: "T",
      recipient: { phone: "0532 123 45 67" },
    });
    expect(row.data.recipient?.phone).toBe("+905321234567");
    expect(
      (
        await service.schedule({
          topic: "a",
          key: "j",
          delayMinutes: 1,
          title: "T",
          recipient: { name: "A" },
        })
      ).data.recipient
    ).toEqual({ name: "A" });
  });

  test("a trigger whose row went while the gate had it is not closed again", async () => {
    const { service, store, clock } = setup({
      rules: [],
      gate: {
        fire: () => {
          store.db.prepare("DELETE FROM reminder_item").run();
          return { status: "queued" };
        },
      },
    });
    await service.schedule({
      topic: "a",
      key: "k",
      delayMinutes: 0,
      title: "T",
    });
    clock.advance(1);
    expect((await service.run()).fired).toBe(1);
    expect(store.rows()).toEqual([]);
  });

  test("editing an own reminder's time keeps its repetition; an empty edit of a rule's row", async () => {
    const { service, found, idOf } = setup();
    const own = await service.add({
      title: "A",
      dueAt: "2026-11-13T06:00:00.000Z",
      repeat: { frequency: "monthly" },
    });
    expect(
      (await service.edit(own.id, { dueAt: "2026-11-20T06:00:00.000Z" }))
        .recurrence
    ).toMatchObject({ frequency: "monthly", start: "2026-11-20" });
    found.critical = [{ key: "p", title: "P" }];
    await service.run();
    expect((await service.edit(idOf("p", "stock.critical"), {})).note).toBe("");
  });
});

describe("edges", () => {
  test("a rule without desktop notifications, a closed task's reminder, the closed list", async () => {
    const { service, notifier, found, idOf } = setup({
      rules: [
        {
          id: "q",
          title: "Q",
          kind: "threshold",
          source: "critical",
          desktop: false,
        },
      ],
      tasks: true,
    });
    await service.setSettings({ digest: false });
    found.critical = [{ key: "a", title: "A" }];
    const task = await service.addTask({ title: "T", dueDate: "2026-11-12" });
    expect(notifier.shown.map((item) => item.title)).toEqual(["T"]);
    const rowId = idOf(task.id, "reminder.task");
    await service.cancelTask(task.id, 1);
    expect((await service.done(rowId)).status).toBe("done");
    expect((await service.list({ view: "closed" })).total).toBe(1);
    await service.setSettings({ desktop: false });
    await service.add({ title: "Sessiz", dueAt: "2026-11-12T06:00:00.000Z" });
    expect((await service.run()).notified).toBe(1);
    expect(notifier.shown).toHaveLength(1);
  });
});
