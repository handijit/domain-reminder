import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { ReminderError, REMINDER_TEXTS as T } from "../../lib/index";
import { ReminderPanel, ReminderTextsProvider } from "../../lib/react";
import { id, setup } from "../support/setup";

const NOW = () => "2026-11-12T07:00:00.000Z";

describe("ReminderPanel", () => {
  test("lists, counts, snoozes, completes, reopens, opens and deletes", async () => {
    const { service, found } = setup();
    found.critical = [
      {
        key: "p",
        title: "Kritik ürün",
        detail: "Raf 2",
        target: { type: "stock.product", id: id(1) },
        severity: "critical",
      },
    ];
    await service.add({
      title: "Kendi notum",
      note: "not",
      dueAt: "2026-11-12T06:00:00.000Z",
    });
    await service.add({ title: "Yarın", dueAt: "2026-11-13T06:00:00.000Z" });
    await service.run();
    const onOpen = vi.fn();
    const onAdd = vi.fn();
    const view = render(
      <ReminderPanel
        api={service}
        now={NOW}
        onOpen={onOpen}
        onAdd={onAdd}
        ruleTitles={{ "stock.critical": "Kritik stok" }}
        pageSize={1}
      />
    );
    expect(screen.getByRole("status").textContent).toBe(T.loading);
    expect(await screen.findByText("Kritik ürün")).toBeTruthy();
    expect(screen.getByText("Kritik stok")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: T.loadMore }));
    expect(await screen.findByText("Kendi notum")).toBeTruthy();
    expect(screen.getByText(/12\.11\.2026 09:00 · Süresi geçti/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: T.open }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ key: "p" }));
    fireEvent.click(screen.getByRole("button", { name: T.newReminder }));
    expect(onAdd).toHaveBeenCalled();
    // Snooze the first for an hour.
    fireEvent.click(
      screen.getAllByRole("button", { name: T.snooze })[0] as HTMLElement
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: T.snoozeHour })
    );
    await screen.findByText(`${T.views.snoozed} (1)`);
    fireEvent.click(screen.getByRole("button", { name: T.done }));
    await screen.findByText(T.empty.due.title);
    view.rerender(
      <ReminderPanel
        api={service}
        now={NOW}
        initialView="closed"
        refreshKey={1}
      />
    );
    fireEvent.click(screen.getByText(T.views.closed));
    expect(await screen.findByText(/tamamlandı$/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: T.reopen }));
    await screen.findByText(T.empty.closed.title);
    fireEvent.click(screen.getByText(new RegExp(`^${T.views.snoozed}`)));
    expect(await screen.findByText(/tarihine ertelendi$/)).toBeTruthy();
    fireEvent.click(screen.getByText(new RegExp(`^${T.views.upcoming}`)));
    expect(await screen.findByText("Yarın")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: T.remove }));
    await screen.findByText(T.empty.upcoming.title);
    fireEvent.change(screen.getByRole("searchbox", { name: T.searchLabel }), {
      target: { value: "yok" },
    });
    expect(await screen.findByText(T.noMatch)).toBeTruthy();
  });

  test("a resolved row, an outbound error, failed loads and refused actions", async () => {
    const page = {
      items: [
        {
          id: id(1),
          ruleId: "x",
          key: "a",
          title: "Çözüldü",
          detail: "",
          note: "",
          severity: "warning",
          status: "resolved",
          stage: "threshold",
          dueDay: null,
          dueAt: null,
          fireAt: NOW(),
          sortAt: NOW(),
          snoozedUntil: null,
          notifiedStage: null,
          notifiedAt: null,
          outboundStage: null,
          outboundStatus: "failed",
          outboundError: "Gönderilemedi",
          target: null,
          recurrence: null,
          data: {},
          createdAt: NOW(),
          updatedAt: NOW(),
          closedAt: NOW(),
        },
        {
          id: id(2),
          ruleId: "",
          key: "b",
          title: "Açık",
          detail: "",
          note: "",
          severity: "info",
          status: "open",
          stage: "",
          dueDay: "2026-11-15",
          dueAt: null,
          fireAt: NOW(),
          sortAt: NOW(),
          snoozedUntil: null,
          notifiedStage: null,
          notifiedAt: null,
          outboundStage: null,
          outboundStatus: null,
          outboundError: null,
          target: { type: "a.b", id: id(3) },
          recurrence: null,
          data: {},
          createdAt: NOW(),
          updatedAt: NOW(),
          closedAt: null,
        },
      ],
      total: 2,
    } as never;
    let fail = true;
    const api = {
      list: vi.fn(async () => {
        if (fail) throw new Error("x");
        return page;
      }),
      counts: async () => ({
        due: 0,
        overdue: 0,
        critical: 0,
        upcoming: 0,
        snoozed: 0,
      }),
      snooze: async () => undefined,
      done: () => {
        throw new ReminderError("Olmaz", "BLOCKED");
      },
      reopen: async () => {
        throw new Error("gizli");
      },
    };
    render(
      <ReminderTextsProvider texts={{ retry: "Bir daha" }}>
        <ReminderPanel api={api} now={NOW} />
      </ReminderTextsProvider>
    );
    expect(await screen.findByText(T.loadFailed)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Bir daha" }));
    expect(await screen.findByText("Gönderilemedi")).toBeTruthy();
    expect(screen.getByText(T.resolved)).toBeTruthy();
    expect(screen.queryByRole("button", { name: T.open })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: T.done }));
    expect((await screen.findByRole("alert")).textContent).toBe("Olmaz");
    fireEvent.click(screen.getByRole("button", { name: T.reopen }));
    await vi.waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(T.actionFailed);
    });
    expect(
      within(screen.getByRole("list")).getAllByRole("listitem")
    ).toHaveLength(2);
  });

  test("load more that fails says so", async () => {
    let calls = 0;
    const api = {
      list: async () => {
        calls += 1;
        if (calls > 1) throw new Error("x");
        return { items: [], total: 0 };
      },
      counts: async () => {
        throw new Error("y");
      },
      snooze: async () => undefined,
      done: async () => undefined,
      reopen: async () => undefined,
    };
    render(<ReminderPanel api={api} />);
    expect(await screen.findByText(T.loadFailed)).toBeTruthy();
  });
});
