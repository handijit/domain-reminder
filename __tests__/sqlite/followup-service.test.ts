import { DatabaseSync } from "node:sqlite";

import {
  createDataContext,
  migrateDataTables,
  migrateModule,
} from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import type {
  FollowupCandidate,
  FollowupId,
  FollowupRuleId,
  FollowupRuleInput,
  FollowupTrigger,
} from "../../lib/index";
import {
  createFollowupService,
  createSqliteReminderStore,
  createTaskService,
  migrateReminderSchema,
  REMINDER_SCHEMA_STEPS,
} from "../../lib/sqlite";
import type { FollowupServiceOptions } from "../../lib/sqlite";
import { createFakeClock, createMemoryReminderStore } from "../../lib/testing";
import { id, START } from "../support/setup";

const client = (n: number) => ({ type: "practice.client", id: id(n) });
const visit = (n: number) => ({ type: "practice.encounter", id: id(100 + n) });
const DAY_MS = 86_400_000;

/** A candidate of client `n` because of its visit `n`. */
const candidate = (
  n: number,
  more: Partial<FollowupCandidate> = {}
): FollowupCandidate => ({
  subject: client(n),
  anchor: visit(n),
  dueOn: "2026-11-12",
  ...more,
});

/** A service whose `no_visit` trigger finds `found` and whose `closed` trigger an event fires. */
const world = (
  options: Partial<Omit<FollowupServiceOptions, "context">> = {}
) => {
  const clock = createFakeClock(START);
  const store = createMemoryReminderStore({ now: clock.ms });
  const found: { list: FollowupCandidate[] } = { list: [] };
  const passive = new Set<string>();
  const triggers: FollowupTrigger[] = [
    { id: "no_visit", find: () => found.list },
    { id: "encounter_closed" },
  ];
  const followups = createFollowupService({
    context: store.context,
    triggers,
    isSubjectActive: (subject) => !passive.has(subject.id),
    ...options,
  });
  const rule = (input: Partial<FollowupRuleInput> = {}) =>
    followups.rules.add({ name: "Gelmeyenler", trigger: "no_visit", ...input });
  /** The only follow-up of a client. */
  const of = (n: number) => {
    const { items } = followups.list({
      subject: client(n),
      statuses: ["open", "contacted", "retry", "booked", "dismissed", "closed"],
    });
    expect(items).toHaveLength(1);
    return items[0] as (typeof items)[number];
  };
  return { clock, store, found, passive, followups, rule, of };
};

const reason = (value: string) =>
  expect.objectContaining({
    details: expect.objectContaining({ reason: value }) as unknown,
  }) as Error;

describe("the migration", () => {
  test("adds the follow-up tables to a file of the first step and keeps its records", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    migrateDataTables(db);
    migrateModule(db, {
      name: "reminder",
      steps: REMINDER_SCHEMA_STEPS.slice(0, 1),
    });
    const context = createDataContext(db);
    const tasks = createTaskService({
      store: createSqliteReminderStore({ context }),
    });
    const task = tasks.addTask({ title: "Ara", dueDate: "2026-11-12" });
    expect(migrateReminderSchema(db)).toEqual({ from: 1, to: 2 });
    expect(tasks.getTask(task.id)).toEqual(task);
    const followups = createFollowupService({ context, triggers: [] });
    expect(followups.list()).toEqual({ items: [], total: 0 });
    db.close();
  });
});

describe("the follow-up rules", () => {
  test("are added, changed, listed and deleted under their checks", () => {
    const { followups, rule } = world({
      triggers: [
        {
          id: "no_visit",
          checkParams: (params) => {
            if (params.days === 0) throw new Error("days");
          },
        },
      ],
      texts: { errors: { followupRuleName: "Ad yok" } },
    });
    const added = rule({ name: " Gelmeyen ", params: { days: 90 } });
    expect(added).toMatchObject({
      version: 1,
      code: null,
      name: "Gelmeyen",
      trigger: "no_visit",
      params: { days: 90 },
      maxAttempts: 3,
      retryDays: 1,
      isActive: true,
    });
    expect(
      followups.rules.update(added.id, 1, {
        name: "A",
        maxAttempts: 5,
        retryDays: 7,
        isActive: false,
      })
    ).toMatchObject({
      version: 2,
      name: "A",
      params: { days: 90 },
      maxAttempts: 5,
      retryDays: 7,
      isActive: false,
    });
    expect(followups.rules.get(added.id).name).toBe("A");
    expect(() => followups.rules.update(added.id, 1, { name: "B" })).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    expect(() => rule({ params: { days: 0 } })).toThrow("days");
    expect(() => rule({ name: " " })).toThrow("Ad yok");
    expect(() => rule({ trigger: "unknown" })).toThrow(
      reason("followupTrigger")
    );
    for (const maxAttempts of [0, 21, 1.5])
      expect(() => rule({ maxAttempts })).toThrow(
        expect.objectContaining({
          code: "INVALID",
          message: "1 ile 20 arasında bir tam sayı yazın.",
          fields: [
            {
              field: "maxAttempts",
              message: "1 ile 20 arasında bir tam sayı yazın.",
            },
          ],
        })
      );
    expect(() => rule({ retryDays: 366 })).toThrow(/365/);
    followups.rules.remove(added.id, 2);
    expect(followups.rules.list()).toEqual([]);
    expect(() => followups.rules.get(added.id)).toThrow(
      reason("followupRuleNotFound")
    );
    expect(() => followups.rules.remove(added.id, 3)).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" })
    );
  });

  test("the program's rules are seeded once, a deleted one never comes back", () => {
    const { followups } = world();
    const seeds = [
      { code: "a", name: "A", trigger: "no_visit" },
      { code: "b", name: "B", trigger: "encounter_closed" },
    ];
    expect(followups.rules.seed(seeds)).toBe(2);
    const [first] = followups.rules.list();
    followups.rules.remove(first?.id as FollowupRuleId, 1);
    expect(
      followups.rules.seed([
        ...seeds,
        { code: "c", name: "C", trigger: "no_visit" },
      ])
    ).toBe(1);
    expect(followups.rules.list().map((each) => each.code)).toEqual(["b", "c"]);
  });

  test("a malformed or repeated trigger is a programmer's mistake", () => {
    expect(() => world({ triggers: [{ id: "Gelmedi" }] })).toThrow(RangeError);
    expect(() => world({ triggers: [{ id: "a" }, { id: "a" }] })).toThrow(
      /two triggers/
    );
  });
});

describe("the scan", () => {
  test("opens each follow-up once, however often it runs", () => {
    const { found, followups, rule, store } = world();
    const { id: ruleId } = rule();
    found.list = [
      candidate(1, { detail: " Kontrol ", assigneeStaffId: id(900) }),
      candidate(2),
      candidate(2),
      candidate(2, { variant: "leg" }),
    ];
    expect(followups.scan()).toEqual({
      added: 3,
      reopened: 0,
      closed: 0,
      failed: [],
    });
    const before = store.context.journal.lastSeq();
    expect(followups.scan()).toMatchObject({ added: 0, closed: 0 });
    expect(store.context.journal.lastSeq()).toBe(before);
    expect(followups.list({ subject: client(1) }).items).toEqual([
      expect.objectContaining({
        ruleId,
        trigger: "no_visit",
        subject: client(1),
        anchor: visit(1),
        variant: "",
        detail: "Kontrol",
        dueOn: "2026-11-12",
        nextOn: "2026-11-12",
        status: "open",
        attempts: 0,
        assigneeStaffId: id(900),
        booking: null,
        closeReason: null,
        closedAt: null,
      }),
    ]);
  });

  test("the database itself refuses a second live row of the same key", () => {
    const { followups, rule, store } = world();
    followups.open(rule().id, candidate(1));
    expect(() =>
      store.db.exec(
        `INSERT INTO reminder_followup (id, created_at, updated_at, rule_id, trigger_code,
           subject_type, subject_id, anchor_type, anchor_id, due_on, next_on)
         SELECT '${id(777)}', created_at, updated_at, rule_id, trigger_code,
           subject_type, subject_id, anchor_type, anchor_id, '2027-01-01', '2027-01-01'
         FROM reminder_followup`
      )
    ).toThrow(/UNIQUE/);
  });

  test("moves the day of an untouched follow-up only", () => {
    const { found, followups, rule, of } = world();
    rule();
    found.list = [candidate(1), candidate(2), candidate(3)];
    followups.scan();
    followups.postpone(of(2).id, 1, "2026-11-20");
    followups.result(of(3).id, 1, { outcome: "unreachable" });
    found.list = [1, 2, 3].map((n) =>
      candidate(n, { dueOn: "2026-11-15", detail: "Yeni" })
    );
    expect(followups.scan().added).toBe(0);
    expect(of(1)).toMatchObject({
      dueOn: "2026-11-15",
      nextOn: "2026-11-15",
      detail: "Yeni",
    });
    expect(of(2)).toMatchObject({ dueOn: "2026-11-12", nextOn: "2026-11-20" });
    expect(of(3)).toMatchObject({ dueOn: "2026-11-12", nextOn: "2026-11-13" });
  });

  test("closes what is no longer found and opens it again when it is", () => {
    const { found, followups, rule, of } = world();
    const { id: ruleId } = rule();
    found.list = [candidate(1), candidate(2), candidate(3)];
    followups.scan();
    followups.result(of(2).id, 1, { outcome: "declined" });
    followups.close(of(3).id, 1);
    found.list = [];
    expect(followups.scan().closed).toBe(1);
    expect(of(1)).toMatchObject({ status: "closed", closeReason: "resolved" });
    expect(of(1).closedAt).not.toBeNull();
    found.list = [
      candidate(1, { dueOn: "2026-12-01" }),
      candidate(2),
      candidate(3),
    ];
    // The user's own decisions stay.
    expect(followups.scan()).toMatchObject({ added: 0, reopened: 1 });
    expect(of(1)).toMatchObject({
      status: "open",
      closeReason: null,
      closedAt: null,
      nextOn: "2026-12-01",
    });
    expect(of(2).status).toBe("dismissed");
    expect(of(3).closeReason).toBe("manual");
    // A rule that is off finds nothing; on again, it finds them again.
    followups.rules.update(ruleId, 1, { isActive: false });
    expect(followups.scan()).toMatchObject({ closed: 1, failed: [] });
    followups.rules.update(ruleId, 2, { isActive: true });
    expect(followups.scan().reopened).toBe(1);
    followups.rules.remove(ruleId, 3);
    expect(followups.scan().closed).toBe(1);
  });

  test("a customer not to be called has no live follow-up", () => {
    const { found, followups, passive, rule, of } = world();
    rule();
    const event = rule({ name: "Kontrol", trigger: "encounter_closed" });
    found.list = [candidate(1), candidate(2)];
    followups.scan();
    const byEvent = followups.open(event.id, candidate(2, { variant: "k" }));
    passive.add(client(2).id);
    expect(followups.scan()).toMatchObject({ added: 0, closed: 2 });
    expect(followups.get(byEvent?.id as FollowupId)).toMatchObject({
      status: "closed",
      closeReason: "subject",
    });
    expect(followups.open(event.id, candidate(2, { variant: "z" }))).toBeNull();
    expect(followups.list().items.map((each) => each.subject)).toEqual([
      client(1),
    ]);
    // Allowed again: what is still found comes back.
    passive.clear();
    expect(followups.scan().reopened).toBe(1);
    expect(followups.closeSubject(client(1))).toBe(1);
    expect(followups.closeSubject(client(1))).toBe(0);
    expect(of(1).closeReason).toBe("subject");
  });

  test("one rule's failure rolls back that rule alone", () => {
    let isBroken = false;
    const triggers: FollowupTrigger[] = [
      { id: "good", find: () => [candidate(1)] },
      {
        id: "bad",
        find: () =>
          isBroken
            ? [candidate(3), candidate(4, { dueOn: "2026-02-30" })]
            : [candidate(2)],
      },
      { id: "gone" },
    ];
    const { store, followups, rule } = world({ triggers });
    const bad = rule({ trigger: "bad" });
    const gone = rule({ trigger: "gone" });
    const off = rule({ trigger: "gone", isActive: false });
    rule({ trigger: "good" });
    expect(followups.scan().added).toBe(2);
    isBroken = true;
    // A later version of the program without the "gone" trigger.
    const later = createFollowupService({
      context: store.context,
      triggers: triggers.slice(0, 2),
    });
    const report = later.scan();
    expect(report).toMatchObject({ added: 0, closed: 0 });
    expect(report.failed.map((each) => each.ruleId).sort()).toEqual(
      [bad.id, gone.id].sort()
    );
    expect(report.failed.map((each) => each.ruleId)).not.toContain(off.id);
    expect(later.list().total).toBe(2);
  });
});

describe("the calls", () => {
  test("three unanswered calls close it, each repeated after the rule's days", () => {
    const { clock, followups, rule, of } = world();
    followups.open(rule({ retryDays: 2 }).id, candidate(1));
    expect(
      followups.result(of(1).id, 1, {
        outcome: "unreachable",
        note: " Meşgul ",
      })
    ).toMatchObject({
      status: "retry",
      attempts: 1,
      nextOn: "2026-11-14",
      lastOutcome: "unreachable",
      resultNote: "Meşgul",
    });
    expect(
      followups.result(of(1).id, 2, {
        outcome: "unreachable",
        nextOn: "2026-11-30",
      })
    ).toMatchObject({ attempts: 2, nextOn: "2026-11-30" });
    expect(
      followups.result(of(1).id, 3, { outcome: "unreachable" })
    ).toMatchObject({
      status: "closed",
      closeReason: "attempts",
      attempts: 3,
    });
    expect(() => followups.result(of(1).id, 4, { outcome: "reached" })).toThrow(
      expect.objectContaining({ code: "WRONG_STATUS" })
    );
    // The rule does not open it again; the user may.
    expect(
      followups.open(of(1).ruleId as FollowupRuleId, candidate(1))?.status
    ).toBe("closed");
    clock.advance(DAY_MS);
    expect(followups.reopen(of(1).id, 4)).toMatchObject({
      status: "open",
      attempts: 0,
      nextOn: "2026-11-13",
      closeReason: null,
    });
    expect(followups.reopen(of(1).id, 5).version).toBe(5);
  });

  test("a reached customer stays on the list until booked or declined", () => {
    const { followups, rule, of } = world();
    const { id: ruleId } = rule();
    followups.open(ruleId, candidate(1));
    followups.open(ruleId, candidate(2));
    expect(followups.result(of(1).id, 1, { outcome: "reached" })).toMatchObject(
      {
        status: "contacted",
        nextOn: "2026-11-12",
        closedAt: null,
      }
    );
    expect(
      followups.result(of(1).id, 2, {
        outcome: "reached",
        nextOn: "2026-12-01",
      }).nextOn
    ).toBe("2026-12-01");
    const booking = { type: "scheduling.appointment", id: id(500) };
    const booked = followups.result(of(1).id, 3, {
      outcome: "booked",
      booking,
    });
    expect(booked).toMatchObject({ status: "booked", booking, attempts: 3 });
    expect(booked.closedAt).not.toBeNull();
    // The appointment was cancelled: the call is due again.
    expect(followups.reopen(booked.id, 4).booking).toBeNull();
    expect(followups.result(of(2).id, 1, { outcome: "booked" })).toMatchObject({
      status: "booked",
      booking: null,
    });
    expect(() =>
      followups.result(of(1).id, 5, { outcome: "maybe" as never })
    ).toThrow(RangeError);
  });

  test("postponing, assigning and closing keep the version read", () => {
    const { followups, rule, of } = world();
    followups.open(rule().id, candidate(1));
    const { id: followupId } = of(1);
    expect(followups.postpone(followupId, 1, "2026-11-20")).toMatchObject({
      status: "open",
      dueOn: "2026-11-12",
      nextOn: "2026-11-20",
      attempts: 0,
    });
    expect(followups.list({ until: "2026-11-19" }).total).toBe(0);
    expect(followups.list({ until: "2026-11-20" }).total).toBe(1);
    expect(() => followups.postpone(followupId, 1, "2026-11-21")).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    expect(() => followups.postpone(followupId, 2, "2026-11-12")).toThrow(
      reason("followupDayPast")
    );
    expect(() => followups.postpone(followupId, 2, "yarın")).toThrow(
      expect.objectContaining({
        fields: [expect.objectContaining({ field: "until" })],
      })
    );
    expect(followups.assign(followupId, 2, id(900)).assigneeStaffId).toBe(
      id(900)
    );
    expect(followups.assign(followupId, 3, null).assigneeStaffId).toBeNull();
    expect(followups.close(followupId, 4, "Taşındı")).toMatchObject({
      closeReason: "manual",
      resultNote: "Taşındı",
    });
    expect(() => followups.assign(followupId, 5, null)).toThrow(
      reason("followupClosed")
    );
    expect(() => followups.get(id(1) as FollowupId)).toThrow(
      reason("followupNotFound")
    );
  });

  test("one added by hand is not bound by the key and the scan leaves it alone", () => {
    const { followups } = world();
    const input = {
      trigger: "no_visit",
      subject: client(1),
      dueOn: "2026-11-12",
    };
    const added = followups.add(input);
    expect(added).toMatchObject({ ruleId: null, anchor: null, status: "open" });
    followups.add({ ...input, anchor: visit(1) });
    expect(followups.scan().closed).toBe(0);
    expect(followups.list().total).toBe(2);
    // Without a rule: a day later, three times.
    expect(
      followups.result(added.id, 1, { outcome: "unreachable" }).nextOn
    ).toBe("2026-11-13");
    expect(() => followups.add({ ...input, trigger: "x" })).toThrow(
      reason("followupTrigger")
    );
    expect(() =>
      followups.add({ ...input, subject: { type: "müşteri", id: "1" } })
    ).toThrow(reason("invalidTarget"));
  });

  test("an event opens nothing for a rule that is off", () => {
    const { followups, rule } = world();
    const off = rule({ trigger: "encounter_closed", isActive: false });
    expect(followups.open(off.id, candidate(1))).toBeNull();
  });

  test("lists by trigger, rule, source record and employee, page by page", () => {
    const { followups, rule } = world({ timeZone: "Europe/Istanbul" });
    const first = rule();
    const second = rule({ trigger: "encounter_closed" });
    followups.open(
      first.id,
      candidate(1, { dueOn: "2026-11-14", assigneeStaffId: id(900) })
    );
    followups.open(second.id, candidate(1, { dueOn: "2026-11-13" }));
    followups.open(second.id, candidate(2, { dueOn: "2026-11-12" }));
    const days = (query: Parameters<typeof followups.list>[0]) =>
      followups.list(query).items.map((each) => each.nextOn.slice(-2));
    expect(days({})).toEqual(["12", "13", "14"]);
    expect(days({ limit: 1, offset: 1 })).toEqual(["13"]);
    expect(followups.list({ limit: 1 }).total).toBe(3);
    expect(days({ triggers: ["no_visit"] })).toEqual(["14"]);
    expect(days({ ruleId: second.id })).toEqual(["12", "13"]);
    expect(days({ anchor: visit(1) })).toEqual(["13", "14"]);
    expect(days({ assigneeStaffId: id(900) })).toEqual(["14"]);
    expect(days({ assigneeStaffId: null })).toEqual(["12", "13"]);
    expect(() => followups.list({ limit: 0 })).toThrow(RangeError);
    expect(() => followups.list({ offset: -1 })).toThrow(/offset/);
  });
});

describe("a customer's merge and disposal", () => {
  /** A `lapsed` trigger whose source record is the customer itself. */
  const lapsed = (n: number): FollowupCandidate => ({
    subject: client(n),
    anchor: client(n),
    dueOn: "2026-11-12",
  });

  test("moves the follow-ups, and the next scan opens none twice", () => {
    const { store, found, followups, rule } = world();
    rule();
    found.list = [candidate(1), lapsed(1), candidate(2)];
    followups.scan();
    expect(
      followups.moveSubject("practice.client", id(1), id(2), "Mükerrer")
    ).toEqual({ moved: 2, merged: 0 });
    expect(followups.list({ subject: client(1) }).total).toBe(0);
    expect(followups.list({ subject: client(2) }).total).toBe(3);
    expect(followups.list({ anchor: client(2) }).total).toBe(1);
    found.list = [
      candidate(1, { subject: client(2) }),
      lapsed(2),
      candidate(2),
    ];
    expect(followups.scan()).toMatchObject({ added: 0, closed: 0 });
    expect(store.context.journal.verify().ok).toBe(true);
    expect(() =>
      followups.moveSubject("practice.client", id(1), id(1))
    ).toThrow(TypeError);
  });

  test.each([
    { worked: 1, kept: "retry" },
    { worked: 2, kept: "retry" },
    { worked: null, kept: "open" },
  ])(
    "where both had the same one, the one worked on stays ($worked)",
    ({ worked, kept }) => {
      const { store, found, followups, rule, of } = world();
      rule();
      found.list = [lapsed(1), lapsed(2)];
      followups.scan();
      if (worked !== null)
        followups.result(of(worked).id, 1, { outcome: "unreachable" });
      const stays = of(worked ?? 2).id;
      expect(followups.moveSubject("practice.client", id(1), id(2))).toEqual({
        moved: 1,
        merged: 1,
      });
      expect(of(2)).toMatchObject({ id: stays, status: kept });
      found.list = [lapsed(2)];
      expect(followups.scan()).toMatchObject({ added: 0, closed: 0 });
      // The deleted one follows too, so nothing names the record that went.
      followups.moveSubject("practice.client", id(2), id(3));
      expect(
        store.db
          .prepare("SELECT DISTINCT subject_id AS id FROM reminder_followup")
          .all()
      ).toEqual([{ id: id(3) }]);
    }
  );

  test.each(["declined", "closed", "postponed"] as const)(
    "a follow-up %s on the card that goes is not called again",
    (how) => {
      const { found, followups, rule, of } = world();
      rule();
      found.list = [lapsed(1), lapsed(2)];
      followups.scan();
      const { id: followupId } = of(1);
      if (how === "declined")
        followups.result(followupId, 1, { outcome: "declined" });
      else if (how === "closed") followups.close(followupId, 1);
      else followups.postpone(followupId, 1, "2026-12-20");
      // Worked on later, but nothing was decided there.
      if (how !== "postponed")
        followups.result(of(2).id, 1, { outcome: "unreachable" });
      followups.moveSubject("practice.client", id(1), id(2));
      found.list = [lapsed(2)];
      expect(followups.scan()).toMatchObject({ added: 0, reopened: 0 });
      expect(of(2).id).toBe(followupId);
      expect(followups.list({ until: "2026-12-19" }).total).toBe(0);
    }
  );

  test("a source record that merged moves under its own customer", () => {
    const { followups, rule } = world();
    const { id: ruleId } = rule();
    // An animal is called about its owner; the owner's two cards become one.
    const owned = (owner: number) => candidate(1, { anchor: client(owner) });
    followups.open(ruleId, owned(8));
    followups.open(ruleId, owned(9));
    expect(followups.moveSubject("practice.client", id(8), id(9))).toEqual({
      moved: 1,
      merged: 1,
    });
    expect(followups.list({ subject: client(1) }).items).toEqual([
      expect.objectContaining({ anchor: client(9) }),
    ]);
  });

  test("one added by hand moves without a collision", () => {
    const { followups } = world();
    for (const n of [1, 2])
      followups.add({
        trigger: "no_visit",
        subject: client(n),
        dueOn: "2026-11-12",
      });
    expect(followups.moveSubject("practice.client", id(1), id(2))).toEqual({
      moved: 1,
      merged: 0,
    });
  });

  test("a disposed customer leaves neither rows nor journal values", () => {
    const { store, followups, rule, of } = world();
    const { id: ruleId } = rule();
    followups.open(ruleId, candidate(1, { detail: "Gizli konu" }));
    followups.open(ruleId, candidate(2));
    const { id: gone } = of(1);
    expect(followups.purgeSubject(client(1), "Saklama süresi doldu")).toBe(1);
    expect(followups.purgeSubject(client(1))).toBe(0);
    expect(followups.list().total).toBe(1);
    const { journal } = store.context;
    expect(
      JSON.stringify(journal.read({ table: "reminder_followup", rowId: gone }))
    ).not.toContain("Gizli konu");
    expect(journal.verify().ok).toBe(true);
  });
});
