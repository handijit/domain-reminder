import { describe, expect, test, vi } from "vitest";

import type {
  DelayedTrigger,
  OutboundResult,
  ReminderTriggerGate,
} from "../../lib/index";
import {
  createReminderService,
  DELAYED_RULE_ID,
  REMINDER_METHODS,
  REMINDER_WRITE_METHODS,
} from "../../lib/index";
import { setup } from "../support/setup";

const MINUTE = 60_000;
const STUDENT = {
  type: "party.contact",
  id: "0193a3c4-7e21-7a3b-9c4d-000000000777",
};

/** A gate that records what it was handed and answers as told. */
const createGate = () => {
  const fired: DelayedTrigger[] = [];
  let next: OutboundResult | Error = { status: "queued" };
  const gate: ReminderTriggerGate = {
    fire: vi.fn((trigger: DelayedTrigger) => {
      if (next instanceof Error) throw next;
      fired.push(structuredClone(trigger));
      return next;
    }),
  };
  return {
    gate,
    fired,
    answer: (result: OutboundResult | Error) => {
      next = result;
    },
  };
};

const absent = {
  topic: "attendance.absent",
  key: "session-1:student-7",
  delayMinutes: 10,
  title: "Veliye devamsızlık bildirimi: Ali",
  detail: "Matematik 10:00",
  target: STUDENT,
  recipient: { name: "Ayşe", phone: "+905551112233" },
  vars: { student: "Ali", lesson: "Matematik", minutes: 10 },
} as const;

const withGate = (options: Parameters<typeof setup>[0] = {}) => {
  const gate = createGate();
  return { ...setup({ rules: [], gate: gate.gate, ...options }), ...gate };
};

describe("delayed triggers (G13)", () => {
  test("waits its minutes, then reaches the engine through the gate once and closes", async () => {
    const { service, clock, fired, notifier, sender, store } = withGate();
    const row = await service.schedule(absent);
    const scheduledAt = clock.now();
    expect(row).toMatchObject({
      ruleId: DELAYED_RULE_ID,
      key: "attendance.absent:session-1:student-7",
      title: absent.title,
      detail: absent.detail,
      status: "open",
      stage: scheduledAt,
      fireAt: "2026-11-12T07:10:00.000Z",
      target: STUDENT,
    });
    expect(
      (await service.list({ view: "upcoming", ruleId: DELAYED_RULE_ID })).total
    ).toBe(1);
    clock.advance(10 * MINUTE - 1);
    expect((await service.run()).fired).toBe(0);
    expect(fired).toEqual([]);
    clock.advance(1);
    const report = await service.run();
    expect(report).toMatchObject({ fired: 1, notified: 0, sent: 0 });
    expect(fired).toEqual([
      {
        reminderId: row.id,
        topic: "attendance.absent",
        key: "session-1:student-7",
        title: absent.title,
        detail: absent.detail,
        target: STUDENT,
        recipient: absent.recipient,
        vars: absent.vars,
        scheduledAt,
        fireAt: "2026-11-12T07:10:00.000Z",
        idempotencyKey: `reminder:${DELAYED_RULE_ID}:attendance.absent:session-1:student-7:${scheduledAt}`,
      },
    ]);
    expect(await service.get(row.id)).toMatchObject({
      status: "resolved",
      closedAt: clock.now(),
      outboundStatus: "queued",
      outboundError: null,
    });
    // Neither the desktop nor the message sender hears of it, and nothing is synced.
    expect(notifier.shown).toEqual([]);
    expect(sender.sent).toEqual([]);
    expect(store.decisions(DELAYED_RULE_ID)).toEqual([]);
    clock.advance(MINUTE);
    expect((await service.run()).fired).toBe(0);
    expect(fired).toHaveLength(1);
  });

  test("a cancel before the wait ends keeps it from the gate; after, there is nothing to cancel", async () => {
    const { service, clock, fired } = withGate();
    const row = await service.schedule(absent);
    clock.advance(5 * MINUTE);
    expect(await service.cancelScheduled(absent.topic, absent.key)).toBe(true);
    expect(await service.cancelScheduled(absent.topic, absent.key)).toBe(false);
    expect(await service.get(row.id)).toMatchObject({
      status: "resolved",
      closedAt: clock.now(),
    });
    clock.advance(10 * MINUTE);
    expect((await service.run()).fired).toBe(0);
    expect(fired).toEqual([]);
    expect(await service.cancelScheduled(absent.topic, "unknown")).toBe(false);
    await service.schedule({ ...absent, key: "session-1:student-8" });
    clock.advance(10 * MINUTE);
    await service.run();
    expect(
      await service.cancelScheduled(absent.topic, "session-1:student-8")
    ).toBe(false);
    expect(fired).toHaveLength(1);
  });

  test("scheduling a key again starts the wait over; after firing it fires again under a new key", async () => {
    const { service, clock, fired } = withGate();
    const first = await service.schedule(absent);
    clock.advance(8 * MINUTE);
    const again = await service.schedule({
      ...absent,
      delayMinutes: 5,
      title: "Veliye bildirim: Ali (düzeltildi)",
    });
    expect(again.id).toBe(first.id);
    expect(again.fireAt).toBe("2026-11-12T07:13:00.000Z");
    clock.advance(3 * MINUTE);
    expect((await service.run()).fired).toBe(0);
    clock.advance(2 * MINUTE);
    expect((await service.run()).fired).toBe(1);
    expect(fired[0]?.title).toBe("Veliye bildirim: Ali (düzeltildi)");
    const third = await service.schedule({ ...absent, delayMinutes: 0 });
    expect(third).toMatchObject({
      id: first.id,
      status: "open",
      closedAt: null,
      outboundStatus: null,
    });
    expect((await service.run()).fired).toBe(1);
    expect(fired).toHaveLength(2);
    expect(fired[1]?.idempotencyKey).not.toBe(fired[0]?.idempotencyKey);
  });

  test("checks its input: topic, key, minutes from 0 to 43200, title, record and values", async () => {
    const { service } = withGate();
    for (const topic of ["", "Yoklama", "a:b", "t".repeat(65)]) {
      await expect(service.schedule({ ...absent, topic })).rejects.toThrow(
        RangeError
      );
    }
    for (const key of ["", "  ", "k".repeat(201)]) {
      await expect(service.schedule({ ...absent, key })).rejects.toThrow(
        RangeError
      );
    }
    for (const delayMinutes of [-1, 1.5, 43_201, Number.NaN]) {
      await expect(
        service.schedule({ ...absent, delayMinutes })
      ).rejects.toThrow(RangeError);
    }
    await expect(
      service.schedule({ ...absent, title: " " })
    ).rejects.toMatchObject({
      code: "INVALID",
      details: { reason: "titleRequired" },
    });
    await expect(
      service.schedule({
        ...absent,
        target: { type: "party.contact", id: "7" },
      })
    ).rejects.toMatchObject({
      code: "INVALID",
      details: { reason: "invalidTarget" },
    });
    await expect(
      service.schedule({ ...absent, vars: { when: {} as never } })
    ).rejects.toThrow(TypeError);
    await expect(
      service.schedule({ ...absent, vars: { n: Number.POSITIVE_INFINITY } })
    ).rejects.toThrow(TypeError);
    await expect(
      service.schedule({ ...absent, recipient: null as never })
    ).rejects.toThrow(TypeError);
    await expect(service.cancelScheduled("Kötü", "k")).rejects.toThrow(
      RangeError
    );
    // The bounds themselves are accepted.
    const longest = await service.schedule({
      ...absent,
      topic: "t".repeat(64),
      key: "k".repeat(200),
      delayMinutes: 43_200,
      target: null,
    });
    expect(longest.fireAt).toBe("2026-12-12T07:00:00.000Z");
    expect(longest.target).toBeNull();
    const bare = await service.schedule({
      topic: "trigger.x",
      key: "1",
      delayMinutes: 0,
      title: "Tetik",
    });
    expect(bare).toMatchObject({ detail: "", data: {}, fireAt: bare.stage });
  });

  test("throws without a gate", async () => {
    const { service } = setup({ rules: [] });
    await expect(service.schedule(absent)).rejects.toThrow(/no gate/);
  });

  test("a trigger without a person, values or record reaches the gate with empty ones", async () => {
    const { service, fired } = withGate();
    await service.schedule({
      topic: "trigger.x",
      key: "event:1",
      delayMinutes: 0,
      title: "Tetik",
    });
    expect((await service.run()).fired).toBe(1);
    expect(fired[0]).toMatchObject({
      topic: "trigger.x",
      key: "event:1",
      detail: "",
      target: null,
      recipient: null,
      vars: {},
    });
  });

  test("the gate's answer is kept: skipped, or failed with its reason", async () => {
    const { service, clock, answer, logger } = withGate();
    answer({ status: "skipped", reason: "Veli bildirimi kapalı" });
    const skipped = await service.schedule(absent);
    clock.advance(10 * MINUTE);
    expect((await service.run()).fired).toBe(0);
    expect(await service.get(skipped.id)).toMatchObject({
      status: "resolved",
      outboundStatus: "skipped",
      outboundError: "Veli bildirimi kapalı",
    });
    answer(new Error("kuyruk kapalı"));
    const failed = await service.schedule({ ...absent, key: "s:2" });
    clock.advance(10 * MINUTE);
    expect((await service.run()).fired).toBe(0);
    expect(await service.get(failed.id)).toMatchObject({
      status: "resolved",
      outboundStatus: "failed",
      outboundError: "Bekleme süresi dolan tetik iletilemedi: kuyruk kapalı",
    });
    expect(logger.warn).toHaveBeenCalledWith("A delayed trigger failed", {
      key: "attendance.absent:s:2",
      error: "kuyruk kapalı",
    });
  });

  test("a computer that was off fires the waiting trigger on its first run, a service without the gate closes it unsent", async () => {
    const { service, clock, store, gate, fired } = withGate();
    await service.schedule(absent);
    await service.schedule({ ...absent, key: "s:2" });
    clock.advance(3 * 60 * MINUTE);
    const restarted = createReminderService({
      store,
      gate,
      now: clock.now,
    });
    expect((await restarted.run()).fired).toBe(2);
    expect(fired.map((trigger) => trigger.fireAt)).toEqual([
      "2026-11-12T07:10:00.000Z",
      "2026-11-12T07:10:00.000Z",
    ]);
    await service.schedule({ ...absent, key: "s:3" });
    clock.advance(10 * MINUTE);
    const logger = { warn: vi.fn() };
    const gateless = createReminderService({
      store,
      now: clock.now,
      logger,
    });
    expect((await gateless.run()).fired).toBe(0);
    const row = store.rows().find((item) => item.key.endsWith(":s:3"));
    expect(row).toMatchObject({
      status: "resolved",
      outboundStatus: "skipped",
      outboundError:
        "Bekleme süresi dolan tetiği alacak bağlantı kurulmamış; tetik iletilmedi.",
    });
    expect(logger.warn).toHaveBeenCalled();
  });

  test("in the inbox: snoozing postpones it, done cancels it, a note stays on this computer", async () => {
    const { service, clock, fired, store } = withGate();
    const row = await service.schedule(absent);
    await service.snooze(row.id, "2026-11-12T07:30:00.000Z");
    await service.edit(row.id, { note: "Öğretmen kontrol edecek" });
    clock.advance(20 * MINUTE);
    expect((await service.run()).fired).toBe(0);
    clock.advance(10 * MINUTE);
    expect((await service.run()).fired).toBe(1);
    expect(fired[0]?.fireAt).toBe("2026-11-12T07:30:00.000Z");
    const other = await service.schedule({ ...absent, key: "s:2" });
    expect((await service.done(other.id)).status).toBe("done");
    expect(await service.cancelScheduled(absent.topic, "s:2")).toBe(false);
    const reopened = await service.reopen(other.id);
    expect(reopened.status).toBe("open");
    clock.advance(30 * MINUTE);
    expect((await service.run()).fired).toBe(0);
    expect(store.decisions(DELAYED_RULE_ID)).toEqual([]);
    // A waiting trigger is cancelled from the snooze too.
    const snoozed = await service.schedule({ ...absent, key: "s:3" });
    await service.snooze(snoozed.id, "2026-11-12T09:00:00.000Z");
    expect(await service.cancelScheduled(absent.topic, "s:3")).toBe(true);
  });

  test("the bridge carries schedule and cancelScheduled as writes", () => {
    expect(REMINDER_METHODS).toContain("schedule");
    expect(REMINDER_WRITE_METHODS).toEqual(
      expect.arrayContaining(["schedule", "cancelScheduled"])
    );
  });
});
