import type { AccountId } from "@handijitcom/domain-party";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import type {
  ReminderCandidate,
  ReminderRuleDefinition,
  TaskKindDefinition,
} from "../../lib/index";
import {
  createReminderService,
  MERGED_STAGE,
  TASK_RULE_ID,
} from "../../lib/index";
import { createFollowupService, createTaskService } from "../../lib/sqlite";
import { createFakeClock, createMemoryReminderStore } from "../../lib/testing";
import { id, START } from "../support/setup";

const FROM = id(1);
const TO = id(2);
const TYPE = "party.account";
const HOUR = 3_600_000;
const target = (account: string) => ({ type: TYPE, id: account });

const RULES: ReminderRuleDefinition[] = [
  {
    id: "due",
    title: "Ödeme günü",
    kind: "date",
    source: "due",
    offsets: [7, 0],
  },
  { id: "limit", title: "Risk limiti", kind: "threshold", source: "limit" },
];
const KINDS: TaskKindDefinition[] = [
  { id: "call", singleOpen: true },
  { id: "note" },
];

const world = () => {
  const clock = createFakeClock(START);
  const store = createMemoryReminderStore({ now: clock.ms });
  /** What the sources answer: the due day per account, the accounts over their limit. */
  const found: { due: Record<string, string>; limit: string[] } = {
    due: {},
    limit: [],
  };
  const candidate = (account: string): ReminderCandidate => ({
    key: `account:${account}`,
    title: "Müşteri",
    target: target(account),
  });
  const reminders = createReminderService({
    store,
    rules: RULES,
    sources: {
      due: () =>
        Object.entries(found.due).map(([account, dueDay]) => ({
          ...candidate(account),
          dueDay,
        })),
      limit: () => found.limit.map(candidate),
    },
    taskKinds: KINDS,
    tasks: true,
    now: clock.now,
  });
  const tasks = createTaskService({ store, taskKinds: KINDS, now: clock.now });
  const followups = createFollowupService({
    context: store.context,
    triggers: [],
    taskKinds: KINDS,
  });
  const run = () => reminders.run({ evaluate: "all" });
  const rowOf = (ruleId: string, account: string) =>
    store
      .rows()
      .find((row) => row.ruleId === ruleId && row.key.endsWith(account));
  const idOf = (ruleId: string, account: string) => {
    const row = rowOf(ruleId, account);
    if (row === undefined) throw new Error(`no row of ${account}`);
    return row.id;
  };
  const merge = () => followups.moveSubject(TYPE, FROM, TO);
  return { clock, store, found, reminders, tasks, run, rowOf, idOf, merge };
};

describe("a rule's reminders in a merge", () => {
  test.each([
    { silenced: FROM, day: "2026-11-13" },
    { silenced: FROM, day: "2026-11-15" },
    { silenced: TO, day: "2026-11-13" },
    { silenced: TO, day: "2026-11-15" },
  ])(
    "one done on either side stays done, whichever day is left ($silenced $day)",
    async ({ silenced, day }) => {
      const { store, found, reminders, run, rowOf, idOf, merge } = world();
      found.due = { [FROM]: "2026-11-13", [TO]: "2026-11-15" };
      await run();
      await reminders.done(idOf("due", silenced));
      expect(merge()).toEqual({
        moved: silenced === FROM ? 1 : 0,
        merged: 0,
      });
      // At once, before any evaluation.
      expect(rowOf("due", FROM)).toBeUndefined();
      expect(rowOf("due", TO)?.status).toBe("done");
      found.due = { [TO]: day };
      const report = await run();
      expect(report).toMatchObject({ inserted: 0, resolved: 0, notified: 0 });
      expect(rowOf("due", TO)).toMatchObject({ status: "done", dueDay: day });
      expect(store.decisions("due")).toEqual([
        expect.objectContaining({
          key: `account:${TO}`,
          status: "done",
          dueDay: day,
        }),
      ]);
      // Settled on that day: a new due day is a new reminder, as always.
      found.due = { [TO]: "2026-11-19" };
      await run();
      expect(rowOf("due", TO)?.status).toBe("open");
      expect(store.context.journal.verify().ok).toBe(true);
    }
  );

  test("a note alone moves and silences nothing", async () => {
    const { found, reminders, run, rowOf, idOf, merge } = world();
    found.due = { [FROM]: "2026-11-13" };
    await run();
    await reminders.edit(idOf("due", FROM), { note: "Eşi ödüyor" });
    merge();
    found.due = { [TO]: "2026-11-13" };
    await run();
    expect(rowOf("due", TO)).toMatchObject({
      status: "open",
      note: "Eşi ödüyor",
    });
  });

  test("the longer snooze and both notes stay", async () => {
    const { clock, found, reminders, run, rowOf, idOf, merge } = world();
    found.due = { [FROM]: "2026-11-13", [TO]: "2026-11-15" };
    await run();
    const until = new Date(clock.ms() + 5 * HOUR).toISOString();
    await reminders.snooze(
      idOf("due", TO),
      new Date(clock.ms() + HOUR).toISOString()
    );
    await reminders.snooze(idOf("due", FROM), until);
    await reminders.edit(idOf("due", FROM), { note: "Cuma arayacak" });
    await reminders.edit(idOf("due", TO), { note: "Eşi ödüyor" });
    expect(merge()).toEqual({ moved: 1, merged: 1 });
    found.due = { [TO]: "2026-11-13" };
    await run();
    expect(rowOf("due", TO)).toMatchObject({
      status: "snoozed",
      snoozedUntil: until,
      note: "Eşi ödüyor\nCuma arayacak",
    });
    clock.advance(6 * HOUR);
    await run();
    expect(rowOf("due", TO)?.status).toBe("open");
  });

  test("a snooze that ends before the next evaluation is over", async () => {
    const { clock, store, found, reminders, run, rowOf, idOf, merge } = world();
    found.due = { [FROM]: "2026-11-13" };
    await run();
    await reminders.snooze(
      idOf("due", FROM),
      new Date(clock.ms() + HOUR).toISOString()
    );
    merge();
    // A second merge before any evaluation keeps the silence too.
    expect(store.decisions("due")[0]?.stage).toBe(MERGED_STAGE);
    clock.advance(2 * HOUR);
    found.due = { [TO]: "2026-11-13" };
    await run();
    expect(rowOf("due", TO)?.status).toBe("open");
    expect(store.decisions("due")).toEqual([]);
  });

  test("a silence follows two merges in a row", async () => {
    const { store, found, reminders, run, rowOf, idOf, merge } = world();
    found.due = { [FROM]: "2026-11-13" };
    await run();
    await reminders.done(idOf("due", FROM));
    merge();
    createFollowupService({
      context: store.context,
      triggers: [],
    }).moveSubject(TYPE, TO, id(3));
    found.due = { [id(3)]: "2026-11-14" };
    await run();
    expect(rowOf("due", id(3))?.status).toBe("done");
  });

  test("a silence nothing is found for does not wait for a later reminder", async () => {
    const { store, found, reminders, run, rowOf, idOf, merge } = world();
    found.due = { [FROM]: "2026-11-13" };
    await run();
    await reminders.done(idOf("due", FROM));
    merge();
    found.due = {};
    // Off, the rule finds nothing either: the decision waits.
    await reminders.setRule("due", { enabled: false });
    await run();
    expect(store.decisions("due")).toHaveLength(1);
    await reminders.setRule("due", { enabled: null });
    await run();
    expect(store.decisions("due")).toEqual([]);
    found.due = { [TO]: "2026-11-14" };
    await run();
    expect(rowOf("due", TO)?.status).toBe("open");
  });

  test("a decision that no longer holds silences nothing", async () => {
    const { found, reminders, run, rowOf, idOf, merge } = world();
    found.due = { [FROM]: "2026-11-12", [TO]: "2026-11-15" };
    await run();
    await reminders.done(idOf("due", FROM));
    // The day moved: the reminder started over and is open again.
    found.due = { [FROM]: "2026-11-14", [TO]: "2026-11-15" };
    await run();
    expect(rowOf("due", FROM)?.status).toBe("open");
    merge();
    found.due = { [TO]: "2026-11-14" };
    await run();
    expect(rowOf("due", TO)?.status).toBe("open");
  });

  test("a snooze of an earlier stage silences nothing", async () => {
    const { clock, found, reminders, run, rowOf, idOf, merge } = world();
    found.due = { [FROM]: "2026-11-13", [TO]: "2026-11-13" };
    await run();
    await reminders.snooze(
      idOf("due", FROM),
      new Date(clock.ms() + 72 * HOUR).toISOString()
    );
    clock.advance(24 * HOUR);
    await run();
    expect(rowOf("due", FROM)?.status).toBe("open");
    merge();
    await run();
    expect(rowOf("due", TO)?.status).not.toBe("snoozed");
  });

  test("a threshold reminder done on one side stays done while it lasts", async () => {
    const { found, reminders, run, rowOf, idOf, merge } = world();
    found.limit = [FROM, TO];
    await run();
    await reminders.done(idOf("limit", FROM));
    merge();
    found.limit = [TO];
    expect(await run()).toMatchObject({ inserted: 0, notified: 0 });
    expect(rowOf("limit", TO)?.status).toBe("done");
    found.limit = [];
    await run();
    found.limit = [TO];
    await run();
    expect(rowOf("limit", TO)?.status).toBe("open");
  });

  test("an open reminder moves without starting over", async () => {
    const { found, run, rowOf, merge } = world();
    found.limit = [TO];
    await run();
    found.limit = [FROM];
    await run();
    const before = rowOf("limit", FROM);
    // The kept account's own is resolved: the open one takes its place.
    expect(rowOf("limit", TO)?.status).toBe("resolved");
    merge();
    found.limit = [TO];
    expect(await run()).toMatchObject({ inserted: 0, updated: 0 });
    expect(rowOf("limit", TO)).toMatchObject({
      id: before?.id,
      status: "open",
      target: target(TO),
    });
  });

  test("a decision made on another computer moves without an inbox row", () => {
    const { store, merge } = world();
    store.apply({
      decisions: [
        {
          ruleId: "due",
          key: `account:${FROM}`,
          dueDay: "2026-11-13",
          stage: "d0",
          status: "snoozed",
          snoozedUntil: "2027-01-01T00:00:00.000Z",
          note: "",
          closedAt: null,
        },
      ],
    });
    expect(merge()).toEqual({ moved: 1, merged: 0 });
    expect(store.decisions("due")).toEqual([
      expect.objectContaining({ key: `account:${TO}`, status: "snoozed" }),
    ]);
  });
});

describe("the tasks and the own reminders in a merge", () => {
  test("move, closed and deleted ones too, and keep their versions", async () => {
    const { store, reminders, tasks, merge } = world();
    const open = tasks.addTask({ title: "Ara", target: target(FROM) });
    const done = tasks.addTask({ title: "Yaz", target: target(FROM) });
    tasks.completeTask(done.id, 1);
    const gone = tasks.addTask({ title: "Sil", target: target(FROM) });
    tasks.removeTask(gone.id, 1);
    await reminders.add({
      title: "Kendi",
      dueAt: "2026-11-12T06:00:00.000Z",
      target: target(FROM),
    });
    expect(merge()).toEqual({ moved: 4, merged: 0 });
    expect(tasks.getTask(open.id)).toMatchObject({
      target: target(TO),
      version: 1,
    });
    expect(tasks.getTask(done.id).target).toEqual(target(TO));
    expect(store.manuals()[0]?.target).toEqual(target(TO));
    expect(
      (await reminders.list({ view: "all", target: target(TO) })).total
    ).toBe(1);
    expect(
      store.db
        .prepare("SELECT COUNT(*) AS n FROM reminder_task WHERE target_id = ?")
        .get(FROM)
    ).toEqual({ n: 0 });
  });

  test("one open task of a single-open type stays, with the earlier day", () => {
    const { tasks, merge } = world();
    const add = (account: string, kind: string | null, more = {}) =>
      tasks.addTask({ title: "Ara", kind, target: target(account), ...more });
    const kept = add(TO, "call", { dueDate: "2026-11-20" });
    const gone = add(FROM, "call", {
      dueDate: "2026-11-14",
      assigneeUserId: "u1",
    });
    for (const account of [FROM, TO]) {
      add(account, "note");
      add(account, null);
    }
    expect(merge()).toEqual({ moved: 3, merged: 1 });
    expect(tasks.getTask(kept.id)).toMatchObject({
      status: "open",
      dueDate: "2026-11-14",
      assigneeUserId: "u1",
    });
    expect(tasks.getTask(gone.id)).toMatchObject({
      status: "cancelled",
      target: target(TO),
    });
    expect(tasks.getTask(gone.id).resultNote).not.toBe("");
    expect(tasks.listTasks({ target: target(TO) }).total).toBe(5);
  });

  test("a single-open task without a twin only moves; no day is no day", () => {
    const { tasks, merge } = world();
    const alone = tasks.addTask({
      title: "Ara",
      kind: "call",
      target: target(FROM),
    });
    expect(merge()).toEqual({ moved: 1, merged: 0 });
    expect(tasks.getTask(alone.id).status).toBe("open");
    const next = tasks.addTask({
      title: "Ara",
      kind: "call",
      target: target(FROM),
    });
    expect(merge()).toEqual({ moved: 1, merged: 1 });
    expect(tasks.getTask(alone.id).dueDate).toBeNull();
    expect(tasks.getTask(next.id).status).toBe("cancelled");
  });

  test.each(["2026-11-25", null])(
    "the kept task's earlier day stays beside %s",
    (dueDate) => {
      const { tasks, merge } = world();
      const add = (account: string, day: string | null) =>
        tasks.addTask({
          title: "Ara",
          kind: "call",
          target: target(account),
          dueDate: day,
        });
      const kept = add(TO, "2026-11-20");
      add(FROM, dueDate);
      merge();
      expect(tasks.getTask(kept.id).dueDate).toBe("2026-11-20");
    }
  );

  test("the task put off stays, on its own day", async () => {
    const { clock, reminders, tasks, run, rowOf, idOf, merge } = world();
    const add = (account: string, dueDate: string) =>
      tasks.addTask({
        title: "Ara",
        kind: "call",
        target: target(account),
        dueDate,
      });
    const kept = add(TO, "2026-11-12");
    const gone = add(FROM, "2026-11-13");
    await run();
    await reminders.snooze(
      idOf(TASK_RULE_ID, gone.id),
      new Date(clock.ms() + 5 * HOUR).toISOString()
    );
    merge();
    await run();
    expect(tasks.getTask(kept.id).status).toBe("cancelled");
    expect(tasks.getTask(gone.id)).toMatchObject({
      status: "open",
      dueDate: "2026-11-13",
    });
    expect(rowOf(TASK_RULE_ID, gone.id)?.status).toBe("snoozed");
  });
});

describe("domain-party's contacts.merge", () => {
  const partyWorld = () => {
    const clock = createFakeClock(START);
    const store = createMemoryReminderStore({ now: clock.ms });
    migratePartySchema(store.db);
    let fails = false;
    const followups = createFollowupService({
      context: store.context,
      taskKinds: KINDS,
      triggers: [
        {
          id: "lapsed",
          find: ({ today }) =>
            accounts().map((account) => ({
              subject: target(account),
              anchor: target(account),
              dueOn: today,
            })),
        },
      ],
    });
    const party = createPartyStore(store.context, {
      onAccountMerge: (from, to) => {
        followups.moveSubject(TYPE, from, to, "Mükerrer");
        if (fails) throw new Error("another module refused");
      },
    });
    const accounts = (): string[] =>
      (
        store.db
          .prepare("SELECT id FROM party_account WHERE deleted_at IS NULL")
          .all() as { id: string }[]
      ).map((row) => row.id);
    const reminders = createReminderService({
      store,
      rules: [RULES[1] as ReminderRuleDefinition],
      sources: {
        limit: () =>
          accounts().map((account) => ({
            key: account,
            title: "Limit",
            target: target(account),
          })),
      },
      now: clock.now,
    });
    const tasks = createTaskService({ store, taskKinds: KINDS });
    const card = () => {
      const contact = party.contacts.save({
        kind: "customer",
        name: "Selin Kaya",
        currency: "TRY",
      });
      const account = party.accounts.forContact(contact.id)[0] as {
        id: AccountId;
      };
      return { contact, account: account.id };
    };
    return {
      store,
      followups,
      party,
      reminders,
      tasks,
      card,
      fail: () => {
        fails = true;
      },
    };
  };

  const prepared = async () => {
    const w = partyWorld();
    const keep = w.card();
    const gone = w.card();
    w.followups.rules.add({ name: "Ara verenler", trigger: "lapsed" });
    expect(w.followups.scan().added).toBe(2);
    const [refused] = w.followups.list({
      subject: target(gone.account),
    }).items;
    if (refused === undefined) throw new Error("no follow-up");
    w.followups.result(refused.id, 1, { outcome: "declined" });
    await w.reminders.run({ evaluate: "all" });
    const row = w.store.rows().find((item) => item.key === gone.account);
    if (row === undefined) throw new Error("no reminder");
    await w.reminders.done(row.id);
    const task = w.tasks.addTask({
      title: "Ara",
      kind: "call",
      target: target(gone.account),
    });
    const merge = () =>
      w.party.contacts.merge({
        keepId: keep.contact.id,
        mergeId: gone.contact.id,
        mergeVersion: gone.contact.version,
      });
    return { ...w, keep, gone, task, merge };
  };

  test("carries the work of the card that goes, and nothing is asked twice", async () => {
    const w = await prepared();
    expect(w.merge().accounts).toEqual([
      { fromId: w.gone.account, toId: w.keep.account },
    ]);
    expect(w.followups.scan()).toMatchObject({
      added: 0,
      reopened: 0,
      failed: [],
    });
    expect(w.followups.list().total).toBe(0);
    expect(await w.reminders.run({ evaluate: "all" })).toMatchObject({
      inserted: 0,
    });
    expect((await w.reminders.counts()).due).toBe(0);
    expect(w.tasks.getTask(w.task.id).target).toEqual(target(w.keep.account));
    expect(w.store.rows()).toEqual([
      expect.objectContaining({ key: w.keep.account, status: "done" }),
    ]);
    expect(w.store.context.journal.verify().ok).toBe(true);
    expect(w.store.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("a merge refused later leaves everything where it was", async () => {
    const w = await prepared();
    const before = w.store.rows();
    w.fail();
    expect(w.merge).toThrow("another module refused");
    expect(w.store.rows()).toEqual(before);
    expect(w.tasks.getTask(w.task.id).target).toEqual(target(w.gone.account));
    expect(
      w.followups.list({
        subject: target(w.gone.account),
        statuses: ["dismissed"],
      }).total
    ).toBe(1);
  });
});
