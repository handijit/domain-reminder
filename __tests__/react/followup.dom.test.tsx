import { AppKitProvider } from "@handijitcom/app-kit/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { reminderError, REMINDER_TEXTS as T } from "../../lib/index";
import { FollowupResultDialog } from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";

const setup = (
  props: Partial<Parameters<typeof FollowupResultDialog>[0]> = {}
) => {
  const onClose = vi.fn();
  const onSave = vi.fn(() => Promise.resolve());
  render(
    <FollowupResultDialog
      isOpen
      name="Ayşe Yılmaz"
      onClose={onClose}
      onSave={onSave}
      {...props}
    />,
    // As in a program: app-kit's provider carries ui's own labels.
    { wrapper: AppKitProvider }
  );
  return { onClose, onSave };
};

const choose = (label: string) => {
  fireEvent.click(screen.getByRole("radio", { name: label }));
};
const save = () => {
  fireEvent.click(screen.getByRole("button", { name: T.followupSave }));
};

describe("FollowupResultDialog", () => {
  test("asks for the result, then saves it with the day and the note", async () => {
    const { onClose, onSave } = setup();
    expect(
      screen.getByRole("dialog", { name: /Arama sonucu · Ayşe Yılmaz/ })
    ).toBeTruthy();
    expect(screen.queryByLabelText(T.followupNextDay)).toBeNull();
    save();
    expect(await screen.findByText(T.followupResultRequired)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
    choose(T.followupOutcomes.unreachable);
    expect(screen.queryByText(T.followupResultRequired)).toBeNull();
    expect(screen.getByText(T.followupNextDayHints.unreachable)).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
    fireEvent.change(screen.getByLabelText(T.followupNextDay), {
      target: { value: "2026-12-01" },
    });
    fireEvent.change(screen.getByLabelText(T.followupNote), {
      target: { value: " Meşgul " },
    });
    save();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(onSave).toHaveBeenCalledWith({
      outcome: "unreachable",
      note: "Meşgul",
      nextOn: "2026-12-01",
    });
  });

  test("a day typed for another result is not sent; an empty one is null", async () => {
    const { onClose, onSave } = setup();
    choose(T.followupOutcomes.reached);
    expect(screen.getByText(T.followupNextDayHints.reached)).toBeTruthy();
    save();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    fireEvent.change(screen.getByLabelText(T.followupNextDay), {
      target: { value: "2026-12-01" },
    });
    choose(T.followupOutcomes.declined);
    save();
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(2);
    });
    expect(onSave.mock.calls).toEqual([
      [{ outcome: "reached", note: "", nextOn: null }],
      [{ outcome: "declined", note: "", nextOn: null }],
    ]);
  });

  test("a refusal keeps the dialog and what was typed", async () => {
    const refusals = [
      reminderError(T, "followupDayPast", {
        fields: [{ field: "nextOn", message: T.errors.followupDayPast }],
      }),
      reminderError(T, "followupClosed"),
      new Error("boom"),
    ];
    const { onClose } = setup({
      outcomes: ["reached"],
      onSave: () => Promise.reject(refusals.shift() as Error),
    });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    choose(T.followupOutcomes.reached);
    for (const message of [
      T.errors.followupDayPast,
      T.errors.followupClosed,
      T.actionFailed,
    ]) {
      save();
      expect(await screen.findByText(message)).toBeTruthy();
    }
    expect(onClose).not.toHaveBeenCalled();
  });
});
