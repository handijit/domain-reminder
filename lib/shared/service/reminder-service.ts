import { DEFAULT_TIME_ZONE, fillText, mergeTexts } from "@handijitcom/app-kit";
import { isInstant, newId, nowUtc } from "@handijitcom/data";
import { addDays } from "@handijitcom/date";
import { nextOccurrence, parseRule } from "@handijitcom/recurrence";
import type { CalendarRule } from "@handijitcom/recurrence";

import type { ManualReminderId, ReminderId, TaskId } from "../../types/ids";
import type { ReminderNotifier } from "../../types/notify";
import type {
  Reminder,
  ReminderCounts,
  ReminderPage,
  ReminderQuery,
  ReminderTarget,
  Severity,
} from "../../types/reminder";
import type {
  ReminderCandidate,
  ReminderRuleDefinition,
  ReminderSource,
  RuleSettings,
  RuleSettingsPatch,
  RuleView,
} from "../../types/rule";
import type { ReminderSettings } from "../../types/settings";
import type {
  DecisionWrite,
  ManualFields,
  ReminderChanges,
  ReminderPatch,
  ReminderStore,
  TaskFields,
} from "../../types/store";
import type {
  Task,
  TaskInput,
  TaskKindDefinition,
  TaskListQuery,
  TaskPage,
  TaskPatch,
} from "../../types/task";
import type { Digest } from "../digest/digest";
import { buildDigest } from "../digest/digest";
import { evaluateRule } from "../engine/evaluate";
import { reconcileManuals, reconcileRule } from "../engine/reconcile";
import { graver } from "../engine/severity";
import { dueLabel } from "../inbox/due-label";
import { normalizeTaskQuery } from "../inbox/query";
import { defineReminderRules, isOffsetList, ruleView } from "../rules/rules";
import { assertSettingsPatch, readSettings } from "../settings/settings";
import type {
  ReminderTextOverrides,
  ReminderTexts,
} from "../texts/reminder.texts";
import { REMINDER_TEXTS } from "../texts/reminder.texts";
import { clockAt, instantAt, later, todayAt } from "../time/time";
import { createTaskRules } from "./task-rules";

/** Where the service reports a failed source or notifier. Default: silent. */
type ReminderLogger = {
  warn: (message: string, details?: Record<string, unknown>) => void;
};

/** The id of the built-in rule that reminds of the tasks' due dates. */
const TASK_RULE_ID = "reminder.task";

/** The built-in task rule's settings (`tasks` of the service). */
type TaskRuleOptions = {
  /** Days before the due date (0–3650). Default `[1, 0]`. */
  offsets?: readonly number[];
  /** Default `info`; an overdue task is critical anyway. */
  severity?: Severity;
  /** The settings list's heading. Default none. */
  group?: string;
};

/** Options of `createReminderService`. */
type ReminderServiceOptions = {
  store: ReminderStore;
  /** The program's rules (checked with `defineReminderRules`). Default none. */
  rules?: readonly ReminderRuleDefinition[];
  /** The rules' sources by id; every date and threshold rule's `source` must be here. */
  sources?: Readonly<Record<string, ReminderSource>>;
  /** Shows desktop notifications. Default: none (the inbox only). */
  notifier?: ReminderNotifier;
  /**
   * The engine's task types and their rules (a result note on completion, one open task per
   * record). A task of a type not listed here has no rule. Default none.
   */
  taskKinds?: readonly TaskKindDefinition[];
  /** The clock, as ISO 8601 UTC instants. Default `@handijitcom/data`'s `nowUtc`. */
  now?: () => string;
  /**
   * The company's time zone (ORTAK §5): where "today", a due day's stages, the
   * notification time and the digest time are taken. Default `Europe/Istanbul`.
   */
  timeZone?: string;
  /** The signed-in user (an `@handijitcom/access` user id), kept as a task's `createdBy`. */
  actor?: () => string | null;
  /**
   * Remind of the open tasks' due dates through the built-in rule `reminder.task` (`true`
   * or its settings). Default false: the task list works without reminders.
   */
  tasks?: boolean | TaskRuleOptions;
  /** The program's words over `REMINDER_TEXTS` (app-kit's `mergeTexts`). */
  texts?: ReminderTextOverrides;
  /**
   * How long an evaluation of the sources stays fresh in an automatic run (ms). A new day
   * always evaluates again. Default 15 minutes.
   */
  evaluateEveryMs?: number;
  logger?: ReminderLogger;
};

/** What a run evaluates: `auto` when stale, `all`, or the listed rules. */
type RunOptions = { evaluate?: "auto" | "all" | readonly string[] };

/** What a run did. */
type RunReport = {
  /** The rules evaluated. */
  evaluated: string[];
  /** Rules whose source failed (nothing of theirs changed). */
  failed: { ruleId: string; message: string }[];
  inserted: number;
  updated: number;
  resolved: number;
  /** Reminders notified (desktop or not). */
  notified: number;
  /** Whether the daily digest was made in this run. */
  digest: boolean;
  /** Closed inbox rows deleted. */
  purged: number;
};

/**
 * The repetition of the user's own reminder: a calendar rule of `@handijitcom/recurrence` without
 * its format, start and time, which the service sets (it starts on the day of the first instant
 * and repeats at its wall clock).
 */
type OwnRepeat = Omit<CalendarRule, "schema" | "start" | "time">;

/** The user's own reminder. */
type OwnReminderInput = {
  title: string;
  note?: string;
  /** When it is due (ISO 8601 UTC). */
  dueAt: string;
  repeat?: OwnRepeat | null;
  /** The record it is about (`party.account` and its id). */
  target?: ReminderTarget | null;
  severity?: Severity;
};

/** A change to a reminder: the note of any; the rest only of the user's own. */
type ReminderEdit = Partial<Omit<OwnReminderInput, "target" | "severity">>;

/** The reminders and tasks of a program: its rules, its inbox and its deliveries. */
type ReminderService = {
  /**
   * Evaluates the rules (when stale, unless told otherwise), brings the own reminders' rows up
   * to date, notifies what has come due, makes the daily digest once a day and deletes old
   * closed rows. Runs never overlap; call it on a
   * timer (every minute), after the program's data changes (`{ evaluate: ["stock.critical"] }`)
   * and after a sync package was applied (`{ evaluate: "all" }`).
   */
  run: (options?: RunOptions) => Promise<RunReport>;
  list: (query: ReminderQuery) => Promise<ReminderPage>;
  counts: () => Promise<ReminderCounts>;
  get: (id: ReminderId) => Promise<Reminder>;
  /** Hides a reminder until `until` (an instant after now). */
  snooze: (id: ReminderId, until: string) => Promise<Reminder>;
  /**
   * Marks a reminder done; the user's own repeating one moves to its next occurrence, a task's
   * reminder completes the task.
   */
  done: (id: ReminderId) => Promise<Reminder>;
  /** Opens a done, resolved or snoozed reminder again, without a new notification. */
  reopen: (id: ReminderId) => Promise<Reminder>;
  add: (input: OwnReminderInput) => Promise<Reminder>;
  edit: (id: ReminderId, edit: ReminderEdit) => Promise<Reminder>;
  /** Deletes the user's own reminder. */
  remove: (id: ReminderId) => Promise<void>;
  rules: () => Promise<RuleView[]>;
  /** Changes a rule's settings and evaluates it at once. */
  setRule: (ruleId: string, patch: RuleSettingsPatch) => Promise<RuleView>;
  settings: () => Promise<ReminderSettings>;
  setSettings: (patch: Partial<ReminderSettings>) => Promise<ReminderSettings>;
  /** The digest as it would be now (nothing is sent). */
  digest: () => Promise<Digest>;
  listTasks: (query?: TaskListQuery) => Promise<TaskPage>;
  getTask: (id: TaskId) => Promise<Task>;
  addTask: (input: TaskInput) => Promise<Task>;
  /** Changes an open task; `version` is the one read (else data's `VERSION_CONFLICT`). */
  updateTask: (id: TaskId, version: number, patch: TaskPatch) => Promise<Task>;
  completeTask: (
    id: TaskId,
    version: number,
    resultNote?: string
  ) => Promise<Task>;
  cancelTask: (
    id: TaskId,
    version: number,
    resultNote?: string
  ) => Promise<Task>;
  reopenTask: (id: TaskId, version: number) => Promise<Task>;
  /** Deletes a task (soft: it stays in the bin and in the journal). */
  removeTask: (id: TaskId, version: number) => Promise<void>;
  /** Called after anything changed reminders or tasks; answers the unsubscribe function. */
  subscribe: (listener: () => void) => () => void;
};

const DAY_MS = 86_400_000;
const SILENT: ReminderLogger = { warn: () => undefined };
const STATE = {
  settings: "settings",
  digestDay: "digest-day",
  purgeDay: "purge-day",
} as const;

type Lock = <T>(work: () => T | Promise<T>) => Promise<T>;

const createLock = (): Lock => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => T | Promise<T>): Promise<T> => {
    const result = tail.then(work);
    tail = result.catch(() => undefined);
    return result;
  };
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const reminderId = (): ReminderId => newId<"reminder.item">();

/** Merges one patch into a list of updates, after an earlier one of the same row. */
const addUpdate = (
  updates: Map<ReminderId, ReminderPatch>,
  id: ReminderId,
  patch: ReminderPatch
): void => {
  updates.set(id, { ...updates.get(id), ...patch });
};

const updatesOf = (
  updates: Map<ReminderId, ReminderPatch>
): ReminderChanges["updates"] =>
  [...updates].map(([id, patch]) => ({ id, patch }));

/** The decision an inbox row stands for now, with some fields changed. */
const decisionFrom = (
  row: Reminder,
  change: Pick<DecisionWrite, "status" | "snoozedUntil" | "closedAt"> &
    Partial<Pick<DecisionWrite, "note">>
): DecisionWrite => ({
  ruleId: row.ruleId,
  key: row.key,
  dueDay: row.dueDay,
  stage: row.stage,
  note: row.note,
  ...change,
});

/**
 * The reminder service over a store: the rule engine, the inbox actions, the tasks, desktop
 * notifications and the daily digest. Pure: the store, the sources, the notifier and the clock
 * are injected, so it runs in the data process or Electron's main process
 * alike. Nothing happens until `run()`. Throws `RangeError` for malformed rules, a rule whose
 * source is missing or an evaluation period that is not positive.
 */
const createReminderService = ({
  store,
  rules: definitions = [],
  sources: programSources = {},
  notifier,
  taskKinds = [],
  now: clock = nowUtc,
  timeZone = DEFAULT_TIME_ZONE,
  actor = () => null,
  tasks: taskOption = false,
  texts: overrides,
  evaluateEveryMs = 15 * 60_000,
  logger = SILENT,
}: ReminderServiceOptions): ReminderService => {
  const texts: ReminderTexts = mergeTexts(REMINDER_TEXTS, overrides);
  const taskRule: ReminderRuleDefinition | null =
    taskOption === false
      ? null
      : {
          id: TASK_RULE_ID,
          title: texts.taskRuleTitle,
          description: texts.taskRuleDescription,
          kind: "date",
          source: TASK_RULE_ID,
          offsets: (taskOption === true ? undefined : taskOption.offsets) ?? [
            1, 0,
          ],
          ...(taskOption !== true && taskOption.group !== undefined
            ? { group: taskOption.group }
            : {}),
          ...(taskOption !== true && taskOption.severity !== undefined
            ? { severity: taskOption.severity }
            : {}),
        };
  const rules = defineReminderRules(
    taskRule === null ? definitions : [...definitions, taskRule]
  );
  const taskSource: ReminderSource = async ({ until }) =>
    (await store.dueTasks(until)).map((task): ReminderCandidate => ({
      key: task.id,
      title: task.title,
      ...(task.description === "" ? {} : { detail: task.description }),
      dueDay: task.dueDate as string,
      ...(task.target === null ? {} : { target: task.target }),
    }));
  const sources: Readonly<Record<string, ReminderSource>> =
    taskRule === null
      ? programSources
      : { ...programSources, [TASK_RULE_ID]: taskSource };
  for (const rule of rules) {
    if (
      rule.kind !== "recurring" &&
      sources[rule.source as string] === undefined
    ) {
      throw new RangeError(
        `createReminderService: rule ${rule.id} needs the source ${String(rule.source)}`
      );
    }
  }
  if (!Number.isFinite(evaluateEveryMs) || evaluateEveryMs <= 0) {
    throw new RangeError(
      `createReminderService: evaluateEveryMs must be a positive number, received ${String(evaluateEveryMs)}`
    );
  }
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const taskRules = createTaskRules({
    texts,
    taskKinds,
    actor,
    caller: "createReminderService",
  });
  const { assertTitle, assertTarget, textOf } = taskRules;
  const lock = createLock();
  const runLock = createLock();
  const listeners = new Set<() => void>();
  let lastEvaluation: { day: string; at: number } | null = null;

  const today = (now: string): string => todayAt(now, timeZone);
  const { refuse } = taskRules;

  const emit = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        logger.warn("A reminder listener failed", { error: messageOf(error) });
      }
    }
  };

  const loadSettings = async (): Promise<ReminderSettings> =>
    readSettings(await store.readState(STATE.settings));

  const loadViews = async (): Promise<Map<string, RuleView>> => {
    const saved = new Map(
      (await store.ruleSettings()).map((row) => [row.ruleId, row])
    );
    return new Map(
      rules.map((rule) => [rule.id, ruleView(rule, saved.get(rule.id))])
    );
  };

  const mustGet = async (id: ReminderId): Promise<Reminder> => {
    const row = await store.get(id);
    if (row === null) throw refuse("notFound");
    return row;
  };

  const mustGetTask = async (id: TaskId): Promise<Task> => {
    const task = await store.getTask(id);
    if (task === null) throw refuse("taskNotFound");
    return task;
  };

  /** Applies an inbox row's patch with other writes, then answers the row. */
  const update = async (
    id: ReminderId,
    patch: ReminderPatch,
    other: Omit<ReminderChanges, "updates"> = {}
  ): Promise<Reminder> => {
    await store.apply({
      ...other,
      updates: [{ id, patch: { ...patch, updatedAt: clock() } }],
    });
    emit();
    return mustGet(id);
  };

  // ---------------------------------------------------------------- evaluation

  const evaluate = async (
    ids: readonly string[],
    report: RunReport
  ): Promise<void> => {
    const now = clock();
    const day = today(now);
    const settings = await loadSettings();
    const views = await loadViews();
    const results: {
      view: RuleView;
      wanted: ReturnType<typeof evaluateRule>;
    }[] = [];
    for (const id of ids) {
      const view = views.get(id) as RuleView;
      const rule = byId.get(id) as ReminderRuleDefinition;
      try {
        const candidates =
          !view.enabled || rule.kind === "recurring"
            ? []
            : await (sources[rule.source as string] as ReminderSource)({
                today: day,
                now,
                until: addDays(day, view.offsets[0] ?? 0),
                rule: view,
              });
        const wanted = view.enabled
          ? evaluateRule(view, candidates, {
              now,
              today: day,
              notifyTime: settings.notifyTime,
              timeZone,
            })
          : [];
        results.push({ view, wanted });
        report.evaluated.push(id);
      } catch (error) {
        report.failed.push({ ruleId: id, message: messageOf(error) });
        logger.warn(fillText(texts.sourceFailed, { rule: view.title }), {
          ruleId: id,
          error: messageOf(error),
        });
      }
    }
    await lock(async () => {
      const changes = {
        inserts: [] as NonNullable<ReminderChanges["inserts"]>[number][],
        updates: [] as NonNullable<ReminderChanges["updates"]>[number][],
        decisions: [] as DecisionWrite[],
      };
      for (const { view, wanted } of results) {
        const change = reconcileRule(
          view,
          await store.rowsOfRule(view.id),
          wanted,
          await store.decisions(view.id),
          now,
          reminderId
        );
        changes.inserts.push(...change.inserts);
        changes.updates.push(...change.updates);
        changes.decisions.push(...change.decisions);
      }
      if (
        changes.inserts.length +
          changes.updates.length +
          changes.decisions.length ===
        0
      ) {
        return;
      }
      await store.apply(changes);
      report.inserted += changes.inserts.length;
      report.updated += changes.updates.length;
      report.resolved += changes.updates.filter(
        (item) => item.patch.status === "resolved"
      ).length;
    });
    lastEvaluation = { day, at: Date.parse(now) };
  };

  /** Brings the own reminders' inbox rows to their synced records. */
  const syncManuals = (report: RunReport): Promise<void> =>
    lock(async () => {
      const change = reconcileManuals(
        await store.rowsOfRule(""),
        await store.manuals(),
        clock(),
        reminderId
      );
      if (
        change.inserts.length +
          change.updates.length +
          change.deletes.length ===
        0
      ) {
        return;
      }
      await store.apply(change);
      report.inserted += change.inserts.length;
      report.updated += change.updates.length + change.deletes.length;
    });

  // ---------------------------------------------------------------- delivery

  const notify = async (
    payload: Parameters<ReminderNotifier["notify"]>[0]
  ): Promise<void> => {
    try {
      await notifier?.notify(payload);
    } catch (error) {
      logger.warn("A desktop notification failed", { error: messageOf(error) });
    }
  };

  const notifyFired = async (
    rows: readonly Reminder[],
    views: Map<string, RuleView>,
    settings: ReminderSettings,
    now: string
  ): Promise<void> => {
    if (rows.length === 0) return;
    if (rows.length > settings.groupAbove) {
      const shown = rows.slice(0, 3).map((row) => row.title);
      const more = rows.length - shown.length;
      await notify({
        kind: "summary",
        title: fillText(texts.summaryTitle, { count: rows.length }),
        body: [
          shown.join(", "),
          ...(more > 0 ? [fillText(texts.summaryMore, { count: more })] : []),
        ].join(" "),
        severity: rows.reduce<Severity>(
          (worst, row) => graver(worst, row.severity),
          "info"
        ),
        reminderIds: rows.map((row) => row.id),
      });
      return;
    }
    for (const row of rows) {
      const ruleTitle =
        row.ruleId === "" ? texts.ownReminder : views.get(row.ruleId)?.title;
      await notify({
        kind: "reminder",
        title: row.title,
        body: [dueLabel(row, now, texts, timeZone), row.detail, ruleTitle]
          .filter((part) => part !== undefined && part !== "")
          .join(" · "),
        severity: row.severity,
        reminderIds: [row.id],
      });
    }
  };

  const deliver = async (report: RunReport): Promise<void> => {
    const now = clock();
    const settings = await loadSettings();
    const views = await loadViews();
    await lock(async () => {
      const updates = new Map<ReminderId, ReminderPatch>();
      const fired: Reminder[] = [];
      for (const row of await store.pending(now)) {
        if (row.status === "snoozed") {
          // The snooze ran out on this computer: the row wakes; the decision needs no write,
          // an expired snooze reads as open everywhere.
          const patch: ReminderPatch = {
            status: "open",
            snoozedUntil: null,
            notifiedStage: null,
            fireAt: row.snoozedUntil as string,
            updatedAt: now,
          };
          addUpdate(updates, row.id, patch);
          fired.push({ ...row, ...patch } as Reminder);
        } else {
          fired.push(row);
        }
      }
      const desktop: Reminder[] = [];
      for (const row of fired) {
        const view = views.get(row.ruleId);
        addUpdate(updates, row.id, {
          notifiedStage: row.stage,
          notifiedAt: now,
          updatedAt: now,
        });
        if (settings.desktop && (view?.desktop ?? true)) desktop.push(row);
      }
      if (updates.size > 0) await store.apply({ updates: updatesOf(updates) });
      report.notified += fired.length;
      await notifyFired(desktop, views, settings, now);
    });
  };

  const makeDigest = async (now: string): Promise<Digest> => {
    const day = today(now);
    const counts = await store.counts(now, day);
    const top = (await store.list({ view: "due", limit: 10 }, now)).items;
    return buildDigest(counts, top, { texts });
  };

  const digestIfDue = async (report: RunReport): Promise<void> => {
    const now = clock();
    const day = today(now);
    const settings = await loadSettings();
    if (
      !settings.digest ||
      now < instantAt(day, settings.digestTime, timeZone) ||
      (await store.readState(STATE.digestDay)) === day
    ) {
      return;
    }
    // Written first: a failing notifier must not repeat the digest every minute.
    await store.writeState(STATE.digestDay, day);
    report.digest = true;
    const digest = await makeDigest(now);
    if (digest.isEmpty) return;
    if (settings.desktop) {
      await notify({
        kind: "digest",
        title: digest.title,
        body: digest.body,
        severity: digest.severity,
        reminderIds: digest.reminderIds,
      });
    }
  };

  const purgeIfDue = async (report: RunReport): Promise<void> => {
    const now = clock();
    const day = today(now);
    if ((await store.readState(STATE.purgeDay)) === day) return;
    const settings = await loadSettings();
    report.purged = await lock(() =>
      store.purge(later(now, -settings.keepClosedDays * DAY_MS))
    );
    await store.writeState(STATE.purgeDay, day);
  };

  const idsToEvaluate = (option: RunOptions["evaluate"]): readonly string[] => {
    if (option === "all") return [...byId.keys()];
    if (option === undefined || option === "auto") {
      const now = clock();
      return lastEvaluation === null ||
        lastEvaluation.day !== today(now) ||
        Date.parse(now) - lastEvaluation.at >= evaluateEveryMs
        ? [...byId.keys()]
        : [];
    }
    const unknown = option.filter((id) => !byId.has(id));
    if (unknown.length > 0) {
      throw new RangeError(`run: unknown rule ${unknown.join(", ")}`);
    }
    return option;
  };

  const run = (options: RunOptions = {}): Promise<RunReport> =>
    runLock(async () => {
      const ids = idsToEvaluate(options.evaluate);
      const report: RunReport = {
        evaluated: [],
        failed: [],
        inserted: 0,
        updated: 0,
        resolved: 0,
        notified: 0,
        digest: false,
        purged: 0,
      };
      if (ids.length > 0) await evaluate(ids, report);
      await syncManuals(report);
      await deliver(report);
      await digestIfDue(report);
      await purgeIfDue(report);
      if (
        report.inserted + report.updated + report.notified + report.purged >
        0
      ) {
        emit();
      }
      return report;
    });

  const evaluateTasks = async (): Promise<void> => {
    if (taskRule !== null) await run({ evaluate: [TASK_RULE_ID] });
  };

  // ---------------------------------------------------------------- validation

  const assertDue = (dueAt: unknown): string => {
    if (!isInstant(dueAt)) throw refuse("dueRequired", "dueAt");
    return dueAt;
  };

  const recurrenceOf = (
    repeat: OwnRepeat | CalendarRule | null | undefined,
    dueAt: string,
    caller: string
  ): CalendarRule | null => {
    if (repeat === undefined || repeat === null) return null;
    if (typeof repeat !== "object") {
      throw new TypeError(`${caller}: repeat must be a calendar rule or null`);
    }
    // A stored rule keeps its own fields; its format, start and time follow the due instant.
    const fields: Record<string, unknown> = { ...repeat };
    delete fields.time;
    try {
      return parseRule({
        ...fields,
        schema: 1,
        start: today(dueAt),
      }) as CalendarRule;
    } catch (error) {
      throw new RangeError(`${caller}: ${messageOf(error)}`, { cause: error });
    }
  };

  // ---------------------------------------------------------------- inbox actions

  /** The own reminder behind an inbox row of rule `""`. */
  const manualOf = async (row: Reminder) => {
    const manual = await store.getManual(row.key as ManualReminderId);
    if (manual === null) throw refuse("notFound");
    return manual;
  };

  const writeManual = (
    manual: { id: ManualReminderId; version: number },
    patch: Partial<ManualFields>
  ): Pick<ReminderChanges, "manuals"> => ({
    manuals: [{ op: "update", id: manual.id, version: manual.version, patch }],
  });

  const snooze = (id: ReminderId, until: string): Promise<Reminder> =>
    lock(async () => {
      if (!isInstant(until) || until <= clock()) {
        throw new RangeError(
          `snooze: until must be an ISO 8601 UTC instant after now, received ${String(until)}`
        );
      }
      const row = await mustGet(id);
      const fields = {
        status: "snoozed" as const,
        snoozedUntil: until,
        closedAt: null,
      };
      if (row.ruleId === "") {
        return update(id, fields, writeManual(await manualOf(row), fields));
      }
      return update(id, fields, {
        decisions: [decisionFrom(row, fields)],
      });
    });

  const done = (id: ReminderId): Promise<Reminder> =>
    lock(async () => {
      const row = await mustGet(id);
      const now = clock();
      const closed = {
        status: "done" as const,
        snoozedUntil: null,
        closedAt: now,
      };
      if (row.ruleId === "") {
        const manual = await manualOf(row);
        if (manual.recurrence !== null) {
          const next = nextOccurrence(
            manual.recurrence,
            addDays(today(manual.dueAt), 1),
            { timeZone }
          );
          if (next !== null) {
            const dueAt = instantAt(
              next.date,
              clockAt(manual.dueAt, timeZone),
              timeZone
            );
            const fields = {
              status: "open" as const,
              dueAt,
              snoozedUntil: null,
              closedAt: null,
            };
            return update(
              id,
              {
                ...fields,
                fireAt: dueAt,
                sortAt: dueAt,
                notifiedStage: null,
                notifiedAt: null,
              },
              writeManual(manual, fields)
            );
          }
        }
        return update(id, closed, writeManual(manual, closed));
      }
      if (row.ruleId === TASK_RULE_ID) {
        const task = await store.getTask(row.key as TaskId);
        if (task !== null && task.status === "open") {
          taskRules.assertResultNote(task, "");
          return update(id, closed, {
            tasks: [
              {
                op: "update",
                id: task.id,
                version: task.version,
                patch: { status: "done", closedAt: now },
              },
            ],
          });
        }
      }
      return update(id, closed, {
        decisions: [decisionFrom(row, closed)],
      });
    });

  const reopen = (id: ReminderId): Promise<Reminder> =>
    lock(async () => {
      const row = await mustGet(id);
      const now = clock();
      const fields = {
        status: "open" as const,
        snoozedUntil: null,
        closedAt: null,
      };
      const patch: ReminderPatch = {
        ...fields,
        fireAt: row.fireAt < now ? row.fireAt : now,
        notifiedStage: row.stage,
      };
      if (row.ruleId === "") {
        return update(id, patch, writeManual(await manualOf(row), fields));
      }
      return update(id, patch, {
        decisions: [decisionFrom(row, fields)],
      });
    });

  const add = (input: OwnReminderInput): Promise<Reminder> =>
    lock(async () => {
      const title = assertTitle(input.title);
      const dueAt = assertDue(input.dueAt);
      const target = assertTarget(input.target);
      const now = clock();
      const manualId = newId<"reminder.manual">();
      const values: ManualFields = {
        title,
        note: textOf(input.note),
        severity: input.severity ?? "info",
        status: "open",
        dueAt,
        snoozedUntil: null,
        recurrence: recurrenceOf(input.repeat, dueAt, "add"),
        target,
        closedAt: null,
      };
      const id = reminderId();
      await store.apply({
        manuals: [{ op: "insert", id: manualId, values }],
        inserts: [
          {
            ...values,
            id,
            ruleId: "",
            key: manualId,
            detail: "",
            stage: "",
            dueDay: null,
            fireAt: dueAt,
            sortAt: dueAt,
            notifiedStage: null,
            notifiedAt: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
      });
      emit();
      return mustGet(id);
    });

  const edit = (id: ReminderId, change: ReminderEdit): Promise<Reminder> =>
    lock(async () => {
      const row = await mustGet(id);
      const own =
        change.title !== undefined ||
        change.dueAt !== undefined ||
        change.repeat !== undefined;
      if (own && row.ruleId !== "") throw refuse("notOwn");
      const patch: ReminderPatch = {};
      if (change.note !== undefined) patch.note = textOf(change.note);
      if (row.ruleId !== "") {
        return update(id, patch, {
          decisions: [
            decisionFrom(row, {
              status: row.status === "resolved" ? "open" : row.status,
              snoozedUntil: row.snoozedUntil,
              closedAt: row.status === "done" ? row.closedAt : null,
              note: patch.note ?? row.note,
            }),
          ],
        });
      }
      const manual = await manualOf(row);
      const fields: Partial<ManualFields> =
        patch.note === undefined ? {} : { note: patch.note };
      if (change.title !== undefined) {
        fields.title = patch.title = assertTitle(change.title);
      }
      if (change.dueAt !== undefined || change.repeat !== undefined) {
        const dueAt =
          change.dueAt === undefined ? manual.dueAt : assertDue(change.dueAt);
        const repeat =
          change.repeat === undefined ? manual.recurrence : change.repeat;
        fields.dueAt = dueAt;
        fields.recurrence = recurrenceOf(repeat, dueAt, "edit");
        Object.assign(patch, {
          dueAt,
          fireAt: dueAt,
          sortAt: dueAt,
          recurrence: fields.recurrence,
          notifiedStage: dueAt === row.dueAt ? row.notifiedStage : null,
        });
      }
      return update(id, patch, writeManual(manual, fields));
    });

  const remove = (id: ReminderId): Promise<void> =>
    lock(async () => {
      const row = await mustGet(id);
      if (row.ruleId !== "") throw refuse("notOwn");
      const manual = await manualOf(row);
      await store.apply({
        manuals: [{ op: "remove", id: manual.id, version: manual.version }],
        deletes: [id],
      });
      emit();
    });

  // ---------------------------------------------------------------- tasks

  /**
   * Refuses an open task of a one-open-per-record type next to another open one of the type on
   * the same record (tasks about no record count as one record).
   */
  const assertSingleOpen = async (
    task: Pick<Task, "kind" | "target"> & { id?: TaskId }
  ): Promise<void> => {
    const query = taskRules.openQuery(task);
    if (query !== null) {
      taskRules.assertNoOtherOpen(task.id, await store.tasks(query));
    }
  };

  const taskWrite = async (
    id: TaskId,
    version: number,
    patch: Partial<TaskFields>,
    {
      open = true,
      check,
    }: {
      open?: boolean;
      /** Refuses the write by the task as it is now (read under the lock). */
      check?: (task: Task) => void | Promise<void>;
    } = {}
  ): Promise<Task> => {
    await lock(async () => {
      const task = await mustGetTask(id);
      if (open && task.status !== "open") throw refuse("taskClosed");
      await check?.(task);
      await store.apply({ tasks: [{ op: "update", id, version, patch }] });
    });
    emit();
    await evaluateTasks();
    return mustGetTask(id);
  };

  const addTask = async (input: TaskInput): Promise<Task> => {
    const id = newId<"reminder.task">();
    await lock(async () => {
      const values = taskRules.newTask(input);
      await assertSingleOpen(values);
      await store.apply({ tasks: [{ op: "insert", id, values }] });
    });
    emit();
    await evaluateTasks();
    return mustGetTask(id);
  };

  const updateTask = async (
    id: TaskId,
    version: number,
    change: TaskPatch
  ): Promise<Task> => {
    const patch = taskRules.taskPatch(change);
    return taskWrite(id, version, patch, {
      check:
        patch.kind === undefined && patch.target === undefined
          ? undefined
          : (task) =>
              assertSingleOpen({
                id,
                kind: patch.kind === undefined ? task.kind : patch.kind,
                target: patch.target === undefined ? task.target : patch.target,
              }),
    });
  };

  const closeTask =
    (status: "done" | "cancelled") =>
    (id: TaskId, version: number, resultNote?: string): Promise<Task> => {
      const note = textOf(resultNote);
      return taskWrite(
        id,
        version,
        { status, resultNote: note, closedAt: clock() },
        status === "done"
          ? {
              check: (task) => {
                taskRules.assertResultNote(task, note);
              },
            }
          : {}
      );
    };

  const reopenTask = (id: TaskId, version: number): Promise<Task> =>
    taskWrite(
      id,
      version,
      { status: "open", closedAt: null },
      { open: false, check: (task) => assertSingleOpen(task) }
    );

  const removeTask = async (id: TaskId, version: number): Promise<void> => {
    await lock(async () => {
      await mustGetTask(id);
      await store.apply({ tasks: [{ op: "remove", id, version }] });
    });
    emit();
    await evaluateTasks();
  };

  // ---------------------------------------------------------------- rules and settings

  const setRule = async (
    ruleId: string,
    patch: RuleSettingsPatch
  ): Promise<RuleView> => {
    if (!byId.has(ruleId))
      throw new RangeError(`setRule: unknown rule ${ruleId}`);
    if (
      patch.offsets !== undefined &&
      patch.offsets !== null &&
      !isOffsetList(patch.offsets)
    ) {
      throw new RangeError(
        "setRule: offsets must be whole days from 0 to 3650"
      );
    }
    await lock(async () => {
      const saved = (await store.ruleSettings()).find(
        (row) => row.ruleId === ruleId
      );
      const next: RuleSettings = {
        ruleId,
        enabled: null,
        offsets: null,
        desktop: null,
        ...saved,
        ...patch,
      };
      await store.saveRuleSettings(next);
    });
    await run({ evaluate: [ruleId] });
    return (await loadViews()).get(ruleId) as RuleView;
  };

  const setSettings = (
    patch: Partial<ReminderSettings>
  ): Promise<ReminderSettings> =>
    lock(async () => {
      assertSettingsPatch(patch);
      const next = { ...(await loadSettings()), ...patch };
      await store.writeState(STATE.settings, JSON.stringify(next));
      return next;
    });

  return {
    run,
    list: async (query) => store.list(query, clock()),
    counts: async () => {
      const now = clock();
      return store.counts(now, today(now));
    },
    get: mustGet,
    snooze,
    done,
    reopen,
    add,
    edit,
    remove,
    rules: async () => [...(await loadViews()).values()],
    setRule,
    settings: loadSettings,
    setSettings,
    digest: () => makeDigest(clock()),
    listTasks: async (query) =>
      store.tasks(normalizeTaskQuery(query, today(clock()))),
    getTask: mustGetTask,
    addTask,
    updateTask,
    completeTask: closeTask("done"),
    cancelTask: closeTask("cancelled"),
    reopenTask,
    removeTask,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

export type {
  OwnReminderInput,
  OwnRepeat,
  ReminderEdit,
  ReminderLogger,
  ReminderService,
  ReminderServiceOptions,
  RunOptions,
  RunReport,
  TaskRuleOptions,
};
export { createReminderService, TASK_RULE_ID };
