import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { DEFAULT_SETTINGS, REMINDER_TEXTS as T } from "../../lib/index";
import {
  ReminderGeneralSettings,
  ReminderPanel,
  TaskPanel,
} from "../../lib/react";
import { id } from "../support/setup";

const NOW = "2026-11-12T07:00:00.000Z";

const reminder = (n: number) => ({
  id: id(n),
  ruleId: "",
  key: `k${String(n)}`,
  title: `Satır ${String(n)}`,
  detail: "",
  note: "",
  severity: "info",
  status: "open",
  stage: "",
  dueDay: null,
  dueAt: null,
  fireAt: NOW,
  sortAt: NOW,
  snoozedUntil: null,
  notifiedStage: null,
  notifiedAt: null,
  outboundStage: null,
  outboundStatus: null,
  outboundError: null,
  target: null,
  recurrence: null,
  data: {},
  createdAt: NOW,
  updatedAt: NOW,
  closedAt: null,
});

describe("panel edges", () => {
  test("a stale answer is dropped, a failed page says so, a thrown text is the general error", async () => {
    let release: (value: unknown) => void = () => undefined;
    let calls = 0;
    const api = {
      list: vi.fn((query: { view: string; offset?: number }) => {
        calls += 1;
        if (calls === 1)
          return new Promise((resolve) => (release = resolve)) as never;
        if (query.offset !== undefined) return Promise.reject(new Error("x"));
        return Promise.resolve({ items: [reminder(1)], total: 2 } as never);
      }),
      counts: async () => ({
        due: 1,
        overdue: 0,
        critical: 0,
        upcoming: 0,
        snoozed: 0,
      }),
      snooze: async () => undefined,
      done: () => {
        throw "kaput";
      },
      reopen: async () => undefined,
    };
    render(<ReminderPanel api={api} now={() => NOW} />);
    fireEvent.click(screen.getByText(new RegExp(`^${T.views.upcoming}`)));
    expect(await screen.findByText("Satır 1")).toBeTruthy();
    await act(async () => {
      release({ items: [reminder(9)], total: 1 });
    });
    expect(screen.queryByText("Satır 9")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: T.loadMore }));
    expect((await screen.findByRole("alert")).textContent).toBe(T.loadFailed);
    fireEvent.click(screen.getByRole("button", { name: T.done }));
    await vi.waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(T.actionFailed);
    });
  });

  test("a task without a due date and a stale task answer", async () => {
    let release: (value: unknown) => void = () => undefined;
    let calls = 0;
    const task = {
      id: id(3),
      version: 1,
      title: "Tarihsiz",
      description: "",
      kind: null,
      target: null,
      assigneeUserId: "u5",
      dueDate: null,
      status: "open",
      resultNote: "",
      closedAt: null,
      createdBy: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const api = {
      listTasks: vi.fn(() => {
        calls += 1;
        if (calls === 1)
          return new Promise((resolve) => (release = resolve)) as never;
        return Promise.resolve({ items: [task], total: 1 } as never);
      }),
      addTask: async () => undefined,
      completeTask: async () => undefined,
      cancelTask: async () => undefined,
      reopenTask: async () => undefined,
    };
    render(<TaskPanel api={api} />);
    fireEvent.click(screen.getByText(T.views.all));
    expect(await screen.findByText(T.taskNoDueDate)).toBeTruthy();
    await act(async () => {
      release({ items: [], total: 0 });
    });
    expect(screen.getByText("Tarihsiz")).toBeTruthy();
    expect(screen.getByText("u5")).toBeTruthy();
  });

  test("a stale task failure is dropped", async () => {
    let fail: (error: Error) => void = () => undefined;
    let calls = 0;
    const api = {
      listTasks: vi.fn(() => {
        calls += 1;
        if (calls === 1)
          return new Promise((_, reject) => (fail = reject)) as never;
        return Promise.resolve({ items: [], total: 0 } as never);
      }),
      addTask: async () => undefined,
      completeTask: async () => undefined,
      cancelTask: async () => undefined,
      reopenTask: async () => undefined,
    };
    render(<TaskPanel api={api} />);
    fireEvent.click(screen.getByText(T.taskStatuses.done));
    expect(await screen.findByText(T.taskEmpty.title)).toBeTruthy();
    await act(async () => {
      fail(new Error("eski"));
    });
    expect(screen.queryByText(T.loadFailed)).toBeNull();
  });

  test("a stale failure is dropped", async () => {
    let fail: (error: Error) => void = () => undefined;
    let calls = 0;
    const api = {
      list: vi.fn(() => {
        calls += 1;
        if (calls === 1)
          return new Promise((_, reject) => (fail = reject)) as never;
        return Promise.resolve({ items: [reminder(2)], total: 1 } as never);
      }),
      counts: async () => ({
        due: 0,
        overdue: 0,
        critical: 0,
        upcoming: 0,
        snoozed: 0,
      }),
      snooze: async () => undefined,
      done: async () => undefined,
      reopen: async () => undefined,
    };
    render(<ReminderPanel api={api} now={() => NOW} />);
    fireEvent.click(screen.getByText(T.views.snoozed));
    expect(await screen.findByText("Satır 2")).toBeTruthy();
    await act(async () => {
      fail(new Error("eski"));
    });
    expect(screen.queryByText(T.loadFailed)).toBeNull();
  });

  test("general settings say a refused change", async () => {
    render(
      <ReminderGeneralSettings
        settings={DEFAULT_SETTINGS}
        onChange={() => Promise.reject(new Error("x"))}
      />
    );
    fireEvent.click(
      screen.getByRole("switch", { name: new RegExp(`^${T.settingDesktop}`) })
    );
    expect((await screen.findByRole("alert")).textContent).toBe(T.actionFailed);
  });
});
