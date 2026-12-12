import { describe, expect, test } from "vitest";

import type { Reminder, ReminderDecision, RuleView } from "../../lib/index";
import {
  assertSettingsPatch,
  buildDigest,
  dateStage,
  decidedStatus,
  DEFAULT_SETTINGS,
  defineReminderRules,
  dueLabel,
  evaluateRule,
  graver,
  isOffsetList,
  isOverdue,
  isReminderTarget,
  normalizeQuery,
  normalizeTaskQuery,
  readSettings,
  reconcileManuals,
  reconcileRule,
  REMINDER_TEXTS,
  ruleView,
  severityRank,
  snoozePresets,
  sortOffsets,
} from "../../lib/index";
import { id } from "../support/setup";

const TZ = "Europe/Istanbul";
const NOW = "2026-11-12T07:00:00.000Z";
const CLOCK = {
  now: NOW,
  today: "2026-11-12",
  notifyTime: "09:00",
  timeZone: TZ,
};

const view = (patch: Partial<RuleView> = {}): RuleView => ({
  id: "r.x",
  title: "Kural",
  description: "",
  group: "",
  kind: "date",
  enabled: true,
  offsets: [7, 0],
  overdue: true,
  desktop: true,
  canSend: false,
  outbound: false,
  severity: "info",
  recurrence: null,
  ...patch,
});

const row = (patch: Partial<Reminder> = {}): Reminder => ({
  id: id(1) as Reminder["id"],
  ruleId: "r.x",
  key: "k",
  title: "A",
  detail: "",
  note: "",
  severity: "info",
  status: "open",
  stage: "d7",
  dueDay: "2026-11-19",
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
  ...patch,
});

describe("stages and evaluation", () => {
  test("a due day's stage is the smallest offset reached, overdue after it", () => {
    expect(dateStage("2026-11-19", "2026-11-12", [30, 7, 0], true)).toEqual({
      stage: "d7",
      startDay: "2026-11-12",
      daysLeft: 7,
    });
    expect(dateStage("2026-11-10", "2026-11-12", [7], true)).toEqual({
      stage: "overdue",
      startDay: "2026-11-11",
      daysLeft: -2,
    });
    expect(dateStage("2026-11-10", "2026-11-12", [7], false)).toBeNull();
    expect(dateStage("2026-12-30", "2026-11-12", [7], true)).toBeNull();
  });

  test("date, threshold and recurring rules make their reminders", () => {
    const [soon, far, late] = evaluateRule(
      view({ offsets: [7, 1, 0] }),
      [
        { key: "a", title: " A ", detail: " d ", dueDay: "2026-11-13" },
        { key: "far", title: "Far", dueDay: "2027-01-01" },
        { key: "b", title: "B", dueDay: "2026-11-01", severity: "warning" },
      ],
      CLOCK
    );
    expect(soon).toMatchObject({
      key: "a",
      title: "A",
      detail: "d",
      stage: "d1",
      severity: "warning",
      fireAt: "2026-11-12T06:00:00.000Z",
    });
    expect(far).toMatchObject({
      key: "b",
      stage: "overdue",
      severity: "critical",
    });
    expect(late).toBeUndefined();
    expect(
      evaluateRule(
        view({ kind: "threshold", offsets: [], severity: "warning" }),
        [
          {
            key: "p",
            title: "P",
            target: { type: "stock.product", id: id(2) },
            recipient: { name: "X" },
            vars: { n: 1 },
          },
        ],
        CLOCK
      )
    ).toEqual([
      {
        key: "p",
        title: "P",
        detail: "",
        target: { type: "stock.product", id: id(2) },
        data: { recipient: { name: "X" }, vars: { n: 1 } },
        severity: "warning",
        stage: "threshold",
        dueDay: null,
        fireAt: NOW,
        sortAt: NOW,
      },
    ]);
    const recurring = view({
      kind: "recurring",
      description: "Aylık bakım",
      offsets: [3, 0],
      recurrence: { schema: 1, frequency: "monthly", start: "2026-10-14" },
    });
    expect(evaluateRule(recurring, [], CLOCK)).toMatchObject([
      {
        key: "2026-11-14",
        dueDay: "2026-11-14",
        detail: "Aylık bakım",
        stage: "d3",
      },
    ]);
    // Out of the window and no overdue: nothing; with overdue: the last one that passed.
    const monthly = {
      schema: 1,
      frequency: "monthly",
      start: "2026-10-01",
    } as const;
    expect(
      evaluateRule(
        view({
          kind: "recurring",
          offsets: [0],
          overdue: false,
          recurrence: monthly,
        }),
        [],
        CLOCK
      )
    ).toEqual([]);
    expect(
      evaluateRule(
        view({ kind: "recurring", offsets: [0], recurrence: monthly }),
        [],
        CLOCK
      )
    ).toMatchObject([{ key: "2026-11-01", stage: "overdue" }]);
  });

  test("a malformed candidate fails the whole rule", () => {
    const bad = [
      [{ key: "", title: "A", dueDay: "2026-11-12" }],
      [
        { key: "a", title: "A", dueDay: "2026-11-12" },
        { key: "a", title: "B", dueDay: "2026-11-12" },
      ],
      [{ key: "a", title: " ", dueDay: "2026-11-12" }],
      [{ key: "a", title: "A", dueDay: "2026-02-30" }],
      [
        {
          key: "a",
          title: "A",
          dueDay: "2026-11-12",
          target: { type: "Cari", id: "1" },
        },
      ],
    ];
    for (const candidates of bad) {
      expect(() => evaluateRule(view(), candidates, CLOCK)).toThrow(TypeError);
    }
  });
});

describe("rules", () => {
  test("defineReminderRules checks and freezes; ruleView applies the user's settings", () => {
    const rules = defineReminderRules([
      { id: "a.b", title: "A", kind: "date", source: "s", offsets: [1, 30, 1] },
      {
        id: "c",
        title: "C",
        kind: "recurring",
        recurrence: { schema: 1, frequency: "yearly", start: "2026-01-01" },
        compose: () => null,
        outboundByDefault: true,
        group: "G",
        description: "D",
        severity: "critical",
        overdue: false,
        enabled: false,
        desktop: false,
      },
    ]);
    expect(Object.isFrozen(rules)).toBe(true);
    expect(ruleView(rules[0] as never)).toMatchObject({
      offsets: [30, 1],
      outbound: false,
      canSend: false,
    });
    expect(
      ruleView(rules[1] as never, {
        ruleId: "c",
        enabled: true,
        offsets: [],
        desktop: null,
        outbound: false,
      })
    ).toMatchObject({
      enabled: true,
      offsets: [0],
      desktop: false,
      outbound: false,
      group: "G",
      overdue: false,
    });
    expect(
      ruleView({
        id: "t",
        title: "T",
        kind: "threshold",
        source: "s",
        offsets: [5],
      }).offsets
    ).toEqual([]);
    const fails = [
      { id: "Bad", title: "T", kind: "date", source: "s" },
      { id: "a", title: " ", kind: "date", source: "s" },
      { id: "a", title: "T", kind: "weekly", source: "s" },
      { id: "a", title: "T", kind: "recurring" },
      {
        id: "a",
        title: "T",
        kind: "recurring",
        recurrence: {
          schema: 1,
          frequency: "weekly",
          start: "2026-01-01",
          weekdays: [],
        },
      },
      {
        id: "a",
        title: "T",
        kind: "recurring",
        recurrence: { schema: 1, meter: "km", every: 10, start: 0 },
      },
      { id: "a", title: "T", kind: "date" },
      { id: "a", title: "T", kind: "date", source: "s", offsets: [4000] },
      { id: "a", title: "T", kind: "date", source: "s", severity: "high" },
      { id: "a", title: "T", kind: "date", source: "s", compose: "x" },
    ];
    for (const rule of fails) {
      expect(() => defineReminderRules([rule as never])).toThrow(RangeError);
    }
    expect(() =>
      defineReminderRules([
        { id: "a", title: "T", kind: "date", source: "s" },
        { id: "a", title: "T", kind: "date", source: "s" },
      ])
    ).toThrow(/two rules/);
    expect(isOffsetList([0, 3650])).toBe(true);
    expect(isOffsetList([1.5])).toBe(false);
    expect(isOffsetList("1")).toBe(false);
    expect(sortOffsets([])).toEqual([0]);
  });
});

describe("decisions and reconciliation", () => {
  const decision = (
    patch: Partial<ReminderDecision> = {}
  ): ReminderDecision => ({
    id: id(5) as ReminderDecision["id"],
    version: 1,
    ruleId: "r.x",
    key: "k",
    dueDay: "2026-11-19",
    stage: "d7",
    status: "done",
    snoozedUntil: null,
    note: "n",
    closedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...patch,
  });

  test("a decision holds for its day, a snooze for its stage and time", () => {
    const item = { dueDay: "2026-11-19", stage: "d7" };
    expect(decidedStatus(undefined, item, "date", NOW).status).toBe("open");
    expect(decidedStatus(decision(), item, "date", NOW).status).toBe("done");
    expect(
      decidedStatus(decision({ dueDay: "2026-11-20" }), item, "date", NOW)
        .status
    ).toBe("open");
    expect(
      decidedStatus(
        decision({ dueDay: null }),
        { dueDay: null, stage: "threshold" },
        "threshold",
        NOW
      ).status
    ).toBe("done");
    const later = "2026-11-13T00:00:00.000Z";
    expect(
      decidedStatus(
        decision({ status: "snoozed", snoozedUntil: later }),
        item,
        "date",
        NOW
      ).status
    ).toBe("snoozed");
    expect(
      decidedStatus(
        decision({ status: "snoozed", snoozedUntil: later, stage: "d0" }),
        item,
        "date",
        NOW
      ).status
    ).toBe("open");
    expect(
      decidedStatus(
        decision({
          status: "snoozed",
          snoozedUntil: "2026-11-01T00:00:00.000Z",
        }),
        item,
        "date",
        NOW
      ).status
    ).toBe("open");
    expect(
      decidedStatus(decision({ status: "open" }), item, "date", NOW).status
    ).toBe("open");
  });

  test("reconcileRule inserts, moves, wakes, resolves and reopens", () => {
    let n = 100;
    const newId = () => id(n++) as Reminder["id"];
    const wanted = (key: string, patch = {}) => ({
      key,
      title: "A",
      detail: "",
      severity: "info" as const,
      stage: "d7",
      dueDay: "2026-11-19",
      fireAt: NOW,
      sortAt: NOW,
      target: null,
      data: {},
      ...patch,
    });
    const result = reconcileRule(
      view(),
      [
        row({ key: "same" }),
        row({
          id: id(2) as Reminder["id"],
          key: "moved",
          dueDay: "2026-11-18",
        }),
        row({
          id: id(3) as Reminder["id"],
          key: "stage",
          stage: "d30",
          status: "snoozed",
          snoozedUntil: "2026-11-20T00:00:00.000Z",
        }),
        row({ id: id(4) as Reminder["id"], key: "gone" }),
        row({
          id: id(6) as Reminder["id"],
          key: "gone-done",
          status: "done",
          closedAt: NOW,
        }),
        row({ id: id(7) as Reminder["id"], key: "back", status: "resolved" }),
        row({
          id: id(8) as Reminder["id"],
          key: "gone-snoozed",
          status: "snoozed",
        }),
      ],
      [
        wanted("same"),
        wanted("moved"),
        wanted("stage", { title: "B" }),
        wanted("new"),
        wanted("back"),
      ],
      [
        decision({ key: "gone-snoozed", status: "snoozed" }),
        decision({ key: "same", note: "not", status: "open" }),
      ],
      NOW,
      newId
    );
    expect(result.inserts.map((item) => item.key)).toEqual(["new"]);
    expect(result.updates.map((item) => [item.id, item.patch.status])).toEqual([
      [id(1), undefined],
      [id(2), "open"],
      [id(3), "open"],
      [id(7), "open"],
      [id(4), "resolved"],
      [id(8), "resolved"],
    ]);
    expect(result.decisions).toMatchObject([
      { key: "gone-snoozed", status: "open", note: "n" },
    ]);
    // A done threshold reminder whose candidate went away is resolved, its decision reopened.
    const threshold = reconcileRule(
      view({ kind: "threshold", offsets: [] }),
      [
        row({
          key: "t",
          stage: "threshold",
          dueDay: null,
          status: "done",
          closedAt: NOW,
        }),
      ],
      [],
      [decision({ key: "t", dueDay: null })],
      NOW,
      newId
    );
    expect(threshold.updates).toEqual([
      { id: id(1), patch: { status: "resolved", updatedAt: NOW } },
    ]);
    expect(threshold.decisions).toHaveLength(1);
    expect(
      reconcileRule(
        view(),
        [row({ key: "same" })],
        [wanted("same")],
        [],
        NOW,
        newId
      ).updates
    ).toEqual([]);
  });

  test("reconcileManuals mirrors the own reminders", () => {
    const manual = {
      id: id(30) as never,
      version: 1,
      title: "M",
      note: "",
      severity: "info" as const,
      status: "snoozed" as const,
      dueAt: NOW,
      snoozedUntil: "2026-11-13T00:00:00.000Z",
      recurrence: null,
      target: null,
      closedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const result = reconcileManuals(
      [
        row({
          ruleId: "",
          key: id(30),
          stage: "",
          dueDay: null,
          dueAt: "2026-11-11T00:00:00.000Z",
        }),
        row({ id: id(9) as Reminder["id"], ruleId: "", key: id(31) }),
      ],
      [
        manual,
        { ...manual, id: id(32) as never, status: "done", closedAt: NOW },
      ],
      NOW,
      () => id(40) as Reminder["id"]
    );
    expect(result.updates[0]?.patch).toMatchObject({
      status: "snoozed",
      dueAt: NOW,
      fireAt: "2026-11-13T00:00:00.000Z",
      notifiedStage: null,
    });
    expect(result.inserts[0]).toMatchObject({
      key: id(32),
      status: "done",
      closedAt: NOW,
    });
    expect(result.deletes).toEqual([id(9)]);
    expect(
      reconcileManuals(
        [],
        [
          {
            ...manual,
            status: "snoozed",
            snoozedUntil: "2026-11-01T00:00:00.000Z",
          },
        ],
        NOW,
        () => id(41) as Reminder["id"]
      ).inserts[0]?.status
    ).toBe("open");
  });
});

describe("labels, snoozes, digest", () => {
  test("dueLabel and isOverdue count in the company's time zone", () => {
    const label = (patch: Partial<Reminder>, now = NOW) =>
      dueLabel(
        { dueDay: null, dueAt: null, ...patch },
        now,
        REMINDER_TEXTS,
        TZ
      );
    expect(label({ dueDay: "2026-11-15" })).toBe("3 gün kaldı");
    expect(label({ dueDay: "2026-11-12" })).toBe("Bugün");
    expect(label({ dueDay: "2026-11-13" })).toBe("Yarın");
    expect(label({ dueDay: "2026-11-10" })).toBe("2 gün gecikti");
    expect(label({ dueAt: "2026-11-12T06:00:00.000Z" })).toBe("Süresi geçti");
    expect(label({ dueAt: "2026-11-12T21:30:00.000Z" })).toBe("Yarın");
    expect(label({})).toBe("Sınırda");
    expect(isOverdue({ dueDay: "2026-11-11", dueAt: null }, NOW, TZ)).toBe(
      true
    );
    expect(
      isOverdue({ dueDay: null, dueAt: "2026-11-12T06:00:00.000Z" }, NOW, TZ)
    ).toBe(true);
    expect(isOverdue({ dueDay: null, dueAt: null }, NOW, TZ)).toBe(false);
  });

  test("snooze presets", () => {
    expect(
      snoozePresets(NOW, "09:00", REMINDER_TEXTS, TZ).map(
        (preset) => preset.until
      )
    ).toEqual([
      "2026-11-12T08:00:00.000Z",
      "2026-11-12T10:00:00.000Z",
      "2026-11-13T06:00:00.000Z",
      "2026-11-19T06:00:00.000Z",
    ]);
  });

  test("the digest's numbers and severity", () => {
    const counts = { due: 2, overdue: 1, critical: 0, upcoming: 0, snoozed: 0 };
    const digest = buildDigest(counts, [row({ dueDay: "2026-11-12" })], {
      texts: REMINDER_TEXTS,
    });
    expect(digest).toMatchObject({
      isEmpty: false,
      body: "Bekleyen: 2 · Geciken: 1",
      severity: "warning",
      reminderIds: [id(1)],
    });
    expect(digest).not.toHaveProperty("subject");
    expect(digest).not.toHaveProperty("text");
    expect(
      buildDigest({ ...counts, critical: 1 }, [], { texts: REMINDER_TEXTS })
        .severity
    ).toBe("critical");
    expect(
      buildDigest({ ...counts, due: 1, overdue: 0 }, [], {
        texts: REMINDER_TEXTS,
      })
    ).toMatchObject({
      severity: "info",
      body: "Bekleyen: 1",
    });
    expect(
      buildDigest({ ...counts, due: 0 }, [], { texts: REMINDER_TEXTS }).isEmpty
    ).toBe(true);
  });
});

describe("queries, settings, references", () => {
  test("normalizeQuery and normalizeTaskQuery", () => {
    expect(
      normalizeQuery({
        view: "due",
        search: " x ",
        ruleId: "",
        target: { type: "a.b", id: id(1) },
      })
    ).toEqual({
      view: "due",
      search: "x",
      limit: 50,
      offset: 0,
      ruleId: "",
      target: { type: "a.b", id: id(1) },
    });
    for (const query of [
      { view: "x" },
      { view: "due", limit: 0 },
      { view: "due", offset: -1 },
    ]) {
      expect(() => normalizeQuery(query as never)).toThrow(RangeError);
    }
    expect(normalizeTaskQuery()).toEqual({
      status: "open",
      search: "",
      limit: 50,
      offset: 0,
    });
    expect(
      normalizeTaskQuery(
        {
          overdue: true,
          status: "all",
          dueBefore: "2026-12-01",
          kind: null,
          assigneeUserId: null,
          target: null,
        },
        "2026-11-12"
      )
    ).toEqual({
      status: "open",
      search: "",
      limit: 50,
      offset: 0,
      assigneeUserId: null,
      withoutTarget: true,
      kind: null,
      dueBefore: "2026-11-12",
    });
    expect(
      normalizeTaskQuery(
        { overdue: true, dueBefore: "2026-11-01" },
        "2026-11-12"
      ).dueBefore
    ).toBe("2026-11-01");
    expect(
      normalizeTaskQuery({ target: { type: "a.b", id: id(1) }, kind: "x" })
        .target
    ).toEqual({ type: "a.b", id: id(1) });
    for (const query of [
      { status: "x" },
      { limit: 501 },
      { offset: 1.5 },
      { withoutTarget: 1 },
      { withoutTarget: true, target: { type: "a.b", id: id(1) } },
      { kind: "Bad" },
      { dueBefore: "x" },
      { overdue: true },
    ]) {
      expect(() => normalizeTaskQuery(query as never)).toThrow(RangeError);
    }
  });

  test("settings are read leniently and patched strictly", () => {
    expect(readSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(readSettings("{bad")).toEqual(DEFAULT_SETTINGS);
    expect(readSettings("3")).toEqual(DEFAULT_SETTINGS);
    expect(
      readSettings(
        JSON.stringify({ notifyTime: "08:15", groupAbove: 99, extra: 1 })
      )
    ).toEqual({ ...DEFAULT_SETTINGS, notifyTime: "08:15" });
    expect(() => assertSettingsPatch({ keepClosedDays: 30 })).not.toThrow();
    expect(() => assertSettingsPatch({ nope: 1 } as never)).toThrow(
      /unknown setting/
    );
    expect(() => assertSettingsPatch({ digestTime: "9:00" })).toThrow(
      /invalid digestTime/
    );
    // The digest is mailed nowhere (Ek A): a recipients setting is refused, a stored one dropped.
    expect(() =>
      assertSettingsPatch({ digestRecipients: ["a@b.co"] } as never)
    ).toThrow(/unknown setting/);
    expect(
      readSettings(JSON.stringify({ digestRecipients: ["a@b.co"] }))
    ).toEqual(DEFAULT_SETTINGS);
  });

  test("record references and severities", () => {
    expect(isReminderTarget({ type: "party.account", id: id(1) })).toBe(true);
    expect(isReminderTarget({ type: `${"a".repeat(61)}.bcd`, id: id(1) })).toBe(
      false
    );
    expect(isReminderTarget({ type: "Party.x", id: id(1) })).toBe(false);
    expect(isReminderTarget(null)).toBe(false);
    expect(graver("warning", "critical")).toBe("critical");
    expect(graver("warning", "info")).toBe("warning");
    expect(severityRank("critical")).toBe(2);
  });
});
