import { describe, expect, test, vi } from "vitest";

import { createElectronNotifier } from "../../lib/electron";
import type { NotificationOptionsLike } from "../../lib/electron";
import type { ReminderNotification } from "../../lib/index";

const createFakeNotification = (supported = true) => {
  const made: {
    options: NotificationOptionsLike;
    listeners: Record<string, (...args: never[]) => void>;
    shown: number;
    closed: number;
  }[] = [];
  class Notification {
    static isSupported = () => supported;
    entry: (typeof made)[number];
    constructor(options: NotificationOptionsLike) {
      this.entry = { options, listeners: {}, shown: 0, closed: 0 };
      made.push(this.entry);
    }
    show() {
      this.entry.shown += 1;
    }
    close() {
      this.entry.closed += 1;
    }
    on(event: string, listener: (...args: never[]) => void) {
      this.entry.listeners[event] = listener;
      return this;
    }
  }
  return { Notification, made };
};

const note = (
  severity: ReminderNotification["severity"]
): ReminderNotification => ({
  kind: "reminder",
  title: "T",
  body: "B",
  severity,
  reminderIds: [],
});

describe("the Electron notifier", () => {
  test("shows, reports clicks and failures, keeps a bounded list, closes all", () => {
    const { Notification, made } = createFakeNotification();
    const onClick = vi.fn();
    const onFailed = vi.fn();
    const notifier = createElectronNotifier({
      Notification,
      onClick,
      onFailed,
      icon: "/i.png",
      maxKept: 2,
    });
    void notifier.notify(note("critical"));
    void notifier.notify(note("info"));
    void notifier.notify(note("warning"));
    expect(made.map((item) => item.options)).toEqual([
      {
        title: "T",
        body: "B",
        silent: false,
        urgency: "critical",
        timeoutType: "never",
        icon: "/i.png",
      },
      {
        title: "T",
        body: "B",
        silent: true,
        urgency: "normal",
        timeoutType: "default",
        icon: "/i.png",
      },
      {
        title: "T",
        body: "B",
        silent: false,
        urgency: "normal",
        timeoutType: "default",
        icon: "/i.png",
      },
    ]);
    expect(notifier.active()).toBe(2);
    made[1]?.listeners.click?.();
    expect(onClick).toHaveBeenCalledWith(note("info"));
    (
      made[1]?.listeners.failed as unknown as (
        event: unknown,
        error: string
      ) => void
    )({}, "denied");
    expect(onFailed).toHaveBeenCalledWith("denied", note("info"));
    expect(notifier.active()).toBe(1);
    made[2]?.listeners.close?.();
    expect(notifier.active()).toBe(0);
    void notifier.notify(note("info"));
    notifier.closeAll();
    expect(made[3]?.closed).toBe(1);
    expect(notifier.active()).toBe(0);
  });

  test("without support nothing shows; without callbacks events are quiet; maxKept is checked", () => {
    const unsupported = createFakeNotification(false);
    void createElectronNotifier({
      Notification: unsupported.Notification,
    }).notify(note("info"));
    expect(unsupported.made).toEqual([]);
    const { Notification, made } = createFakeNotification();
    void createElectronNotifier({ Notification, silent: () => false }).notify(
      note("info")
    );
    expect(made[0]?.options.silent).toBe(false);
    expect(made[0]?.options).not.toHaveProperty("icon");
    made[0]?.listeners.click?.();
    (
      made[0]?.listeners.failed as unknown as (
        event: unknown,
        error: string
      ) => void
    )({}, "x");
    expect(() => createElectronNotifier({ Notification, maxKept: 0 })).toThrow(
      RangeError
    );
  });
});
