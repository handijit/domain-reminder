import { describe, expect, test } from "vitest";

import {
  createFakeClock,
  createFakeNotifier,
  createMemoryReminderStore,
} from "../../lib/testing";

describe("the testing entry", () => {
  test("the clock, the notifier and the memory store", () => {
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
    const store = createMemoryReminderStore();
    expect(store.rows()).toEqual([]);
    expect(store.context).toBeDefined();
    store.close();
  });
});
