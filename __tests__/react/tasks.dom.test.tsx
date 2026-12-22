import { ReadOnlyProvider } from "@handijitcom/app-kit/react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, test, vi } from "vitest";

import { reminderError, REMINDER_TEXTS as T } from "../../lib/index";
import { ReminderPanel, TaskPanel } from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";
import { id, setup } from "../support/setup";

const NOW = () => "2026-11-12T07:00:00.000Z";

describe("TaskPanel", () => {
  test("adds, completes with a result note, cancels, reopens and opens", async () => {
    const { service } = setup({
      rules: [],
      taskKinds: [{ id: "feedback.complaint", resultNoteRequired: true }],
    });
    const record = { type: "workorder.work_order", id: id(5) };
    await service.addTask({
      title: "Şikâyet",
      kind: "feedback.complaint",
      target: record,
      dueDate: "2026-11-10",
      description: "Ses geliyor",
      assigneeUserId: "u1",
    });
    await service.addTask({
      title: "Yarın ara",
      target: record,
      dueDate: "2026-11-13",
      assigneeUserId: "u9",
    });
    await service.addTask({
      title: "Haftaya",
      target: record,
      dueDate: "2026-11-30",
    });
    const onOpen = vi.fn();
    render(
      <TaskPanel
        api={service}
        target={record}
        assignees={[{ id: "u1", name: "Ayşe" }]}
        onOpen={onOpen}
        now={NOW}
      />
    );
    expect(screen.getByRole("status").textContent).toBe(T.loading);
    expect(await screen.findByText("Şikâyet")).toBeTruthy();
    expect(screen.getByText("Ayşe")).toBeTruthy();
    expect(screen.getByText("u9")).toBeTruthy();
    expect(screen.getByText(T.taskUnassigned)).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
    fireEvent.click(
      screen.getAllByRole("button", { name: T.open })[0] as HTMLElement
    );
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Şikâyet" })
    );
    // Completing without a note is refused by the type's rule.
    fireEvent.click(
      screen.getAllByRole("button", { name: T.taskComplete })[0] as HTMLElement
    );
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: T.save }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      T.errors.resultNoteRequired
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: T.taskComplete })[0] as HTMLElement
    );
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Parça değişti" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: T.save }));
    await vi.waitFor(() => {
      expect(screen.queryByText("Şikâyet")).toBeNull();
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: T.taskCancel })[0] as HTMLElement
    );
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: T.cancel }));
    fireEvent.click(
      screen.getAllByRole("button", { name: T.taskCancel })[0] as HTMLElement
    );
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: T.save }));
    await vi.waitFor(() => {
      expect(screen.queryByText("Yarın ara")).toBeNull();
    });
    fireEvent.click(screen.getByText(T.views.all));
    expect(await screen.findByText("Parça değişti")).toBeTruthy();
    expect(screen.getAllByText(/kapandı$/)).toHaveLength(2);
    fireEvent.click(
      screen.getAllByRole("button", { name: T.taskReopen })[0] as HTMLElement
    );
    await vi.waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: T.taskReopen })
      ).toHaveLength(1);
    });
    // A new task about the record; Cancel closes the form without saving.
    fireEvent.click(screen.getByRole("button", { name: T.newTask }));
    expect(screen.queryByRole("button", { name: T.newTask })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: T.taskTitle })
    );
    fireEvent.click(screen.getByRole("button", { name: T.cancel }));
    fireEvent.click(screen.getByRole("button", { name: T.newTask }));
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    expect(await screen.findByText(T.errors.titleRequired)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: T.taskTitle }), {
      target: { value: "Yeni iş" },
    });
    fireEvent.change(screen.getByLabelText(T.taskDescription), {
      target: { value: "Açıklama" },
    });
    fireEvent.change(screen.getByLabelText(T.taskDueDate), {
      target: { value: "2026-12-01" },
    });
    fireEvent.click(
      screen.getByRole("combobox", { name: new RegExp(T.taskAssignee) })
    );
    fireEvent.click(screen.getByRole("option", { name: "Ayşe" }));
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    expect(await screen.findByText("Yeni iş")).toBeTruthy();
    expect(
      (await service.listTasks({ search: "yeni" })).items[0]
    ).toMatchObject({
      target: record,
      assigneeUserId: "u1",
      dueDate: "2026-12-01",
    });
    fireEvent.change(
      screen.getByRole("searchbox", { name: T.taskSearchLabel }),
      { target: { value: "hiçbiri" } }
    );
    expect(await screen.findByText(T.noMatch)).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
  });

  test("leaves the primary button to the page; only its open form has one", async () => {
    const { service } = setup({ rules: [] });
    await service.addTask({ title: "Ara", dueDate: "2026-11-13" });
    const { container } = render(<TaskPanel api={service} now={NOW} />);
    const primaries = (): string[] =>
      Array.from(container.querySelectorAll('[class*="ui-button--primary"]'))
        // The result dialog is in the page, closed.
        .filter((button) => button.closest("dialog") === null)
        .map((button) => button.textContent ?? "");
    await screen.findByText("Ara");
    expect(screen.getByRole("button", { name: T.taskComplete })).toBeTruthy();
    expect(primaries()).toEqual([]);
    // Without assignees nobody can be assigned: a row does not say "unassigned".
    expect(screen.queryByText(T.taskUnassigned)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: T.newTask }));
    expect(primaries()).toEqual([T.save]);
  });

  test("while the program is read-only every write is greyed, opening stays", async () => {
    const { service } = setup({ rules: [] });
    await service.addTask({
      title: "Ara",
      target: { type: "party.account", id: id(5) },
    });
    const done = await service.addTask({ title: "Bitti" });
    await service.completeTask(done.id, done.version);
    await service.add({ title: "Not", dueAt: "2026-11-12T06:00:00.000Z" });
    const inReadOnly = (panel: ReactElement) =>
      render(
        <ReadOnlyProvider notice={{ message: "x", tooltip: "Yalnız okunur" }}>
          {panel}
        </ReadOnlyProvider>
      );
    const isGreyed = (name: string) =>
      (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
    const tasks = inReadOnly(
      <TaskPanel api={service} now={NOW} onOpen={() => undefined} />
    );
    await screen.findByText("Ara");
    for (const name of [T.newTask, T.taskCancel, T.taskComplete])
      expect(isGreyed(name), name).toBe(true);
    expect(isGreyed(T.open)).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: T.taskStatuses.done }));
    await screen.findByText("Bitti");
    expect(isGreyed(T.taskReopen)).toBe(true);
    tasks.unmount();
    inReadOnly(
      <ReminderPanel api={service} now={NOW} onAdd={() => undefined} />
    );
    await screen.findByText("Not");
    for (const name of [T.newReminder, T.snooze, T.done, T.remove])
      expect(isGreyed(name), name).toBe(true);
  });

  test("an empty list, a failed load and a refused save", async () => {
    let fail = true;
    const api = {
      listTasks: vi.fn(async () => {
        if (fail) throw new Error("x");
        return { items: [], total: 0 };
      }),
      addTask: vi
        .fn(async (): Promise<unknown> => {
          throw new Error("gizli");
        })
        .mockRejectedValueOnce(
          reminderError(T, "invalidDate", {
            fields: [{ field: "dueDate", message: T.errors.invalidDate }],
          })
        ),
      completeTask: async () => undefined,
      cancelTask: async () => undefined,
      reopenTask: async () => undefined,
    };
    render(<TaskPanel api={api} />);
    expect(await screen.findByText(T.loadFailed)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: T.retry }));
    expect(await screen.findByText(T.taskEmpty.title)).toBeTruthy();
    // Regression: ui's Button submits by default, so Cancel saved the typed task.
    fireEvent.click(screen.getByRole("button", { name: T.newTask }));
    fireEvent.change(screen.getByRole("textbox", { name: T.taskTitle }), {
      target: { value: "Vazgeçilen" },
    });
    fireEvent.click(screen.getByRole("button", { name: T.cancel }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.addTask).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: T.taskTitle })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: T.newTask }));
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: T.taskTitle }), {
      target: { value: "A" },
    });
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    expect(await screen.findByText(T.errors.invalidDate)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    expect((await screen.findByRole("alert")).textContent).toBe(T.actionFailed);
    expect(api.addTask).toHaveBeenCalledWith({
      title: "A",
      description: "",
      dueDate: null,
      assigneeUserId: null,
    });
  });
});
