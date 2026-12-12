import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import {
  DEFAULT_SETTINGS,
  REMINDER_TEXTS as T,
  ReminderError,
  ruleView,
} from "../../lib/index";
import {
  ReminderForm,
  ReminderGeneralSettings,
  ReminderRuleSettings,
  useReminderTexts,
} from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";

const NOW = () => "2026-11-12T07:00:00.000Z";

describe("ReminderForm", () => {
  test("checks its fields, saves the wall clock as an instant and says a refusal", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const onCancel = vi.fn();
    render(
      <ReminderForm
        onSubmit={onSubmit}
        onCancel={onCancel}
        now={NOW}
        target={{ type: "party.account", id: "x" }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    expect(await screen.findByText(T.errors.titleRequired)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(new RegExp(`^${T.formTitle}`)), {
      target: { value: " Ara " },
    });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${T.formDay}`)), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    expect(await screen.findByText(T.errors.dueRequired)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(new RegExp(`^${T.formDay}`)), {
      target: { value: "2026-11-20" },
    });
    fireEvent.change(screen.getByLabelText(T.formTime), {
      target: { value: "14:30" },
    });
    fireEvent.change(screen.getByLabelText(T.formNote), {
      target: { value: " not " },
    });
    fireEvent.click(
      screen.getByRole("combobox", { name: new RegExp(T.formRepeat) })
    );
    fireEvent.click(screen.getByRole("option", { name: T.repeatWeek }));
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        title: "Ara",
        note: "not",
        dueAt: "2026-11-20T11:30:00.000Z",
        repeat: { frequency: "weekly" },
        target: { type: "party.account", id: "x" },
      });
    });
    // Regression: ui's Button is a submit button by default, so Cancel saved the reminder.
    fireEvent.click(screen.getByRole("button", { name: T.cancel }));
    expect(onCancel).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    onSubmit.mockRejectedValueOnce(new ReminderError("Reddedildi", "INVALID"));
    fireEvent.click(
      screen.getByRole("combobox", { name: new RegExp(T.formRepeat) })
    );
    fireEvent.click(screen.getByRole("option", { name: T.repeatNone }));
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    expect((await screen.findByRole("alert")).textContent).toBe("Reddedildi");
    expect(await violationsInBothThemes()).toEqual([]);
  });

  test("defaults: no cancel, no target", async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(<ReminderForm onSubmit={onSubmit} initialTitle="Başlık" />);
    expect(screen.queryByRole("button", { name: T.cancel })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: T.save }));
    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.not.objectContaining({ target: expect.anything() })
      );
    });
  });
});

describe("settings", () => {
  test("rule settings: switches, days, groups and a refused change", async () => {
    const onChange = vi.fn(async () => undefined);
    const rules = [
      ruleView({
        id: "a",
        title: "SKT",
        group: "Stok",
        kind: "date",
        source: "s",
        offsets: [30, 7],
        compose: () => null,
      }),
      ruleView({ id: "b", title: "Kritik", kind: "threshold", source: "s" }),
      ruleView({
        id: "c",
        title: "Bakım",
        kind: "recurring",
        recurrence: { schema: 1, frequency: "yearly", start: "2026-01-01" },
      }),
      ruleView({
        id: "d",
        title: "Vade",
        kind: "date",
        source: "s",
        overdue: false,
        description: "Açıklama",
      }),
      ruleView({
        id: "e",
        title: "Ödeme",
        kind: "date",
        source: "s",
        overdue: false,
      }),
      ruleView({
        id: "f",
        title: "Kapalı",
        kind: "date",
        source: "s",
        enabled: false,
      }),
    ];
    render(<ReminderRuleSettings rules={rules} onChange={onChange} />);
    expect(screen.getByText("Stok")).toBeTruthy();
    expect(screen.getByText(T.ruleThreshold)).toBeTruthy();
    expect(screen.getByText(T.ruleRecurring)).toBeTruthy();
    expect(screen.getByText("Açıklama")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: /^SKT/ }));
    expect(onChange).toHaveBeenLastCalledWith("a", { enabled: false });
    fireEvent.click(
      screen.getAllByRole("switch", { name: T.ruleDesktop })[0] as HTMLElement
    );
    expect(onChange).toHaveBeenLastCalledWith("a", { desktop: false });
    fireEvent.click(
      screen.getByRole("switch", { name: new RegExp(T.ruleOutbound) })
    );
    expect(onChange).toHaveBeenLastCalledWith("a", { outbound: true });
    const days = screen.getAllByRole("textbox", {
      name: T.ruleDays,
    })[0] as HTMLInputElement;
    fireEvent.blur(days);
    fireEvent.change(days, { target: { value: "3, x" } });
    fireEvent.blur(days);
    expect(await screen.findByText(T.ruleDaysInvalid)).toBeTruthy();
    fireEvent.change(days, { target: { value: "14, , 1" } });
    fireEvent.keyDown(days, { key: "a" });
    fireEvent.keyDown(days, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("a", { offsets: [14, 1] });
    onChange.mockRejectedValueOnce(new Error("x"));
    fireEvent.click(screen.getByRole("switch", { name: /^Kapalı/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(T.actionFailed);
  });

  test("general settings: times and the digest", async () => {
    const onChange = vi.fn(async () => undefined);
    const view = render(
      <ReminderGeneralSettings
        settings={DEFAULT_SETTINGS}
        onChange={onChange}
      />
    );
    fireEvent.click(
      screen.getByRole("switch", { name: new RegExp(`^${T.settingDesktop}`) })
    );
    expect(onChange).toHaveBeenLastCalledWith({ desktop: false });
    fireEvent.click(
      screen.getByRole("switch", { name: new RegExp(`^${T.settingDigest}`) })
    );
    expect(onChange).toHaveBeenLastCalledWith({ digest: false });
    const notify = screen.getByLabelText(T.settingNotifyTime);
    fireEvent.change(notify, { target: { value: "7" } });
    fireEvent.blur(notify);
    expect(await screen.findByText(T.settingInvalidTime)).toBeTruthy();
    fireEvent.change(notify, { target: { value: "07:45" } });
    fireEvent.blur(notify);
    expect(onChange).toHaveBeenLastCalledWith({ notifyTime: "07:45" });
    const digestTime = screen.getByLabelText(T.settingDigestTime);
    fireEvent.change(digestTime, { target: { value: "06:00" } });
    fireEvent.blur(digestTime);
    expect(onChange).toHaveBeenLastCalledWith({ digestTime: "06:00" });
    // Ek A: no e-mail addresses for the digest.
    expect(screen.queryByText(/e-posta/i)).toBeNull();
    view.rerender(
      <ReminderGeneralSettings
        settings={{ ...DEFAULT_SETTINGS, digest: false }}
        onChange={onChange}
      />
    );
    expect(screen.queryByLabelText(T.settingDigestTime)).toBeNull();
  });

  test("the texts hook reads the defaults", () => {
    const Probe = () => <span>{useReminderTexts().panelTitle}</span>;
    render(<Probe />);
    expect(screen.getByText(T.panelTitle)).toBeTruthy();
  });
});
