import { describe, expect, test } from "vitest";

import {
  createFakeClock,
  createFakeNotifier,
  createFakeSender,
  createMemoryReminderStore,
} from "../../lib/testing";

describe("the testing entry", () => {
  test("the clock, the notifier, the sender and the memory store", () => {
    const clock = createFakeClock(0);
    clock.set("2026-11-12T07:00:00.000Z");
    clock.advance(1000);
    expect(clock.now()).toBe("2026-11-12T07:00:01.000Z");
    expect(clock.ms()).toBe(Date.parse("2026-11-12T07:00:01.000Z"));
    expect(() => createFakeClock("never")).toThrow(RangeError);
    expect(() => clock.set(Number.NaN)).toThrow(/FakeClock.set/);
    const notifier = createFakeNotifier();
    void notifier.notify({
      kind: "digest",
      title: "T",
      body: "",
      severity: "info",
      reminderIds: [],
    });
    expect(notifier.shown).toHaveLength(1);
    notifier.fail(new Error("off"));
    expect(() =>
      notifier.notify({
        kind: "digest",
        title: "T",
        body: "",
        severity: "info",
        reminderIds: [],
      })
    ).toThrow("off");
    const sender = createFakeSender();
    const message = {
      channel: "sms" as const,
      to: "+905321234567",
      text: "x",
      idempotencyKey: "k",
    };
    expect(sender.send(message)).toEqual({ status: "queued" });
    void sender.send(message);
    expect(sender.sent).toHaveLength(1);
    sender.answer(new Error("down"));
    expect(() => sender.send(message)).toThrow("down");
    const store = createMemoryReminderStore();
    expect(store.rows()).toEqual([]);
    expect(store.context).toBeDefined();
    store.close();
  });
});
