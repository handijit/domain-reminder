import { describe, expect, test } from "vitest";

import {
  asReminderClient,
  createReminderClient,
  createReminderDispatcher,
  isReminderError,
  REFUSAL_CODES,
  refusalOf,
  REMINDER_METHODS,
  REMINDER_TEXTS,
  REMINDER_WRITE_METHODS,
  ReminderError,
  reminderError,
  reviveReminderError,
} from "../../lib/index";
import { setup } from "../support/setup";

describe("the bridge", () => {
  test("a client over a dispatcher carries refusals with their reasons; read-only refuses writes", async () => {
    const { service } = setup();
    let readOnly = false;
    const dispatcher = createReminderDispatcher(service, {
      readOnly: () => readOnly,
    });
    const client = createReminderClient(
      (method, args) => dispatcher(method, args) as never
    );
    const error = await client
      .add({ title: " ", dueAt: "2026-11-12T07:00:00.000Z" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ReminderError);
    expect(error).toMatchObject({
      code: "INVALID",
      details: { reason: "titleRequired" },
    });
    expect(refusalOf(error as ReminderError)).toBe("titleRequired");
    expect((await client.counts()).due).toBe(0);
    readOnly = true;
    await expect(
      client.add({ title: "A", dueAt: "2026-11-12T07:00:00.000Z" })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    const local = asReminderClient(service, { readOnly: () => true });
    await expect(local.setSettings({})).rejects.toMatchObject({
      code: "READ_ONLY",
    });
    expect((await asReminderClient(service).settings()).notifyTime).toBe(
      "09:00"
    );
    expect(createReminderDispatcher(service)).toBeTypeOf("function");
    expect(REMINDER_METHODS.slice(0, 8)).toEqual([
      "list",
      "counts",
      "get",
      "rules",
      "settings",
      "digest",
      "listTasks",
      "getTask",
    ]);
    expect(REMINDER_WRITE_METHODS[0]).toBe("snooze");
  });

  test("errors: codes, reasons, revival", () => {
    const error = reminderError(REMINDER_TEXTS, "taskAlreadyOpen", {
      details: { taskId: "x" },
      values: {},
    });
    expect(error).toMatchObject({
      name: "ReminderError",
      code: "CONFLICT",
      details: { taskId: "x", reason: "taskAlreadyOpen" },
    });
    expect(isReminderError(error)).toBe(true);
    expect(isReminderError(new Error("x"))).toBe(false);
    const revived = reviveReminderError({
      name: "ReminderError",
      code: "NOT_FOUND",
      message: "m",
      fields: [],
      details: {},
    });
    expect(revived).toMatchObject({ code: "NOT_FOUND", message: "m" });
    expect(refusalOf(revived)).toBe("NOT_FOUND");
    expect(
      Object.values(REFUSAL_CODES).every((code) =>
        [
          "INVALID",
          "NOT_FOUND",
          "WRONG_STATUS",
          "BLOCKED",
          "CONFLICT",
        ].includes(code)
      )
    ).toBe(true);
    expect(reminderError(REMINDER_TEXTS, "notFound").details).toEqual({
      reason: "notFound",
    });
  });
});
