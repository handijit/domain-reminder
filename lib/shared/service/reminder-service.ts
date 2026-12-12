import { DEFAULT_TIME_ZONE, fillText, mergeTexts } from "@handijitcom/app-kit";
import { isCalendarDate, isInstant, newId, nowUtc } from "@handijitcom/data";
import { addDays, daysBetween } from "@handijitcom/date";
import { nextOccurrence, parseRule } from "@handijitcom/recurrence";
import type { CalendarRule } from "@handijitcom/recurrence";
import { normalizePhone } from "@handijitcom/tr";

import type { ManualReminderId, ReminderId, TaskId } from "../../types/ids";
import type { ReminderNotifier } from "../../types/notify";
import type {
  OutboundDraft,
  OutboundMessage,
  OutboundRecipient,
  ReminderSender,
} from "../../types/outbound";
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
import type {
  DelayedTrigger,
  DelayedTriggerInput,
  ReminderTriggerGate,
} from "../../types/trigger";
import type { Digest } from "../digest/digest";
import { buildDigest } from "../digest/digest";
import { evaluateRule, OVERDUE_STAGE } from "../engine/evaluate";
import { reconcileManuals, reconcileRule } from "../engine/reconcile";
import { graver } from "../engine/severity";
import { reminderError } from "../errors/reminder-error";
import type { ReminderRefusal } from "../errors/reminder-error";
import { dueLabel } from "../inbox/due-label";
import { isTaskKind, normalizeTaskQuery } from "../inbox/query";
import { defineReminderRules, isOffsetList, ruleView } from "../rules/rules";
import { assertSettingsPatch, readSettings } from "../settings/settings";
import type {
  ReminderTextOverrides,
  ReminderTexts,
} from "../texts/reminder.texts";
import { REMINDER_TEXTS } from "../texts/reminder.texts";
import { clockAt, endOfDay, instantAt, later, todayAt } from "../time/time";
import { isBlank, isReminderTarget } from "../validation/target";

/** Where the service reports a failed source, notifier or sender. Default: silent. */
type ReminderLogger = {
  warn: (message: string, details?: Record<string, unknown>) => void;
};

/** The id of the built-in rule that reminds of the tasks' due dates. */
const TASK_RULE_ID = "reminder.task";

/**
 * The rule id of the delayed triggers' inbox rows (`schedule`): a row's key is
 * `<topic>:<key>`, so `list({ view: "upcoming", ruleId: DELAYED_RULE_ID })` lists the waiting
 * ones. It is no rule of the settings list.
 */
const DELAYED_RULE_ID = "reminder.delayed";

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
  /** The message add-on's registration point (ORTAK §13), bound only when the licence has it. Default: none. */
  sender?: ReminderSender;
  /**
   * The outbound gate the delayed triggers (`schedule`) reach the engine through when their
   * wait is over. Default: none, and `schedule` throws.
   */
  gate?: ReminderTriggerGate;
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
  /** Outbound messages handed to the sender. */
  sent: number;
  /** Delayed triggers whose wait was over, handed to the gate. */
  fired: number;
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
   * to date, notifies what has come due, hands outbound messages to the sender, makes the
   * daily digest once a day and deletes old closed rows. Runs never overlap; call it on a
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
  /**
   * Schedules a delayed trigger on this computer: after `delayMinutes` the next run hands it
   * to the gate and closes its row (`resolved`, with the gate's answer). Scheduling a key that
   * is already there replaces it and starts the wait over. Answers its inbox row (planned until
   * it fires). Throws `RangeError` without a gate or for a malformed topic, key or delay.
   */
  schedule: (input: DelayedTriggerInput) => Promise<Reminder>;
  /**
   * Cancels a delayed trigger that has not fired yet (the absence was corrected): its row is
   * closed (`resolved`) and never reaches the gate. Answers whether one was waiting.
   */
  cancelScheduled: (topic: string, key: string) => Promise<boolean>;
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
const MAX_TEXT = 2000;
const MAX_TRIGGER_KEY = 200;
const MAX_DELAY_MINUTES = 43_200;
const MINUTE_MS = 60_000;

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
 * and outbound delivery and the daily digest. Pure: the store, the sources, the notifier, the
 * sender and the clock are injected, so it runs in the data process or Electron's main process
 * alike. Nothing happens until `run()`. Throws `RangeError` for malformed rules, a rule whose
 * source is missing or an evaluation period that is not positive.
 */
const createReminderService = ({
  store,
  rules: definitions = [],
  sources: programSources = {},
  notifier,
  sender,
  gate,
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
  const kinds = new Map<string, TaskKindDefinition>();
  for (const kind of taskKinds) {
    if (!isTaskKind(kind.id)) {
      throw new RangeError(
        `createReminderService: a task kind id must be lower-case letters, digits, ".", "-" and "_" (at most 64), received ${JSON.stringify(kind.id)}`
      );
    }
    if (kinds.has(kind.id)) {
      throw new RangeError(
        `createReminderService: two task kinds have the id ${kind.id}`
      );
    }
    kinds.set(kind.id, kind);
  }
  const lock = createLock();
  const runLock = createLock();
  /** The delayed triggers' rows the gate has now (see `fireTriggers`). */
  const firing = new Set<ReminderId>();
  const listeners = new Set<() => void>();
  let lastEvaluation: { day: string; at: number } | null = null;

  const today = (now: string): string => todayAt(now, timeZone);
  const refuse = (
    reason: ReminderRefusal,
    field?: string
  ): ReturnType<typeof reminderError> =>
    reminderError(
      texts,
      reason,
      field === undefined
        ? {}
        : { fields: [{ field, message: texts.errors[reason] }] }
    );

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
      if (changes.inserts.length + changes.updates.length === 0) return;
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

  /**
   * One polymorphic reference of a draft (`partyType` + `partyId`, `sourceType` + `sourceId`),
   * checked as the message add-on checks it on submit (ORTAK §2): a type
   * `<package>.<entity>` and the record's UUIDv7, both or neither; blank (`""`, `null`) counts
   * as absent. Anything else fails the message with its reason, before it is handed over.
   */
  const referenceOf = (
    row: Reminder,
    role: "party" | "source",
    type: unknown,
    id: unknown
  ): ReminderTarget | null => {
    if (isBlank(type) && isBlank(id)) return null;
    const reference = { type, id };
    if (!isReminderTarget(reference)) {
      throw new TypeError(
        `rule ${row.ruleId}: ${role}Type and ${role}Id must name a record together (${role}Type <package>.<entity>, ${role}Id its UUIDv7), received ${JSON.stringify(reference)}`
      );
    }
    return reference;
  };

  /**
   * The message for a draft: its person and the record it is about checked, blank pairs left
   * out, and the reminder's target as the record when the draft names none.
   */
  const outboundOf = (
    draft: OutboundDraft,
    row: Reminder
  ): Omit<OutboundMessage, "idempotencyKey"> => {
    const { partyType, partyId, sourceType, sourceId, ...rest } = draft;
    if (rest.channel === "sms" || rest.channel === "whatsapp") {
      // A phone leaves the package as E.164 (ORTAK §6), or the message fails with its reason.
      const phone = normalizePhone(rest.to);
      if (phone === undefined) {
        throw new TypeError(
          `rule ${row.ruleId}: to must be a Turkish phone number on ${rest.channel}, received ${JSON.stringify(rest.to)}`
        );
      }
      rest.to = phone;
    }
    const party = referenceOf(row, "party", partyType, partyId);
    const source =
      referenceOf(row, "source", sourceType, sourceId) ??
      (row.target === null
        ? null
        : referenceOf(row, "source", row.target.type, row.target.id));
    return {
      ...rest,
      ...(party === null ? {} : { partyType: party.type, partyId: party.id }),
      ...(source === null
        ? {}
        : { sourceType: source.type, sourceId: source.id }),
    };
  };

  /** Composes and hands over one reminder's message; answers its patch. */
  const sendOne = async (
    row: Reminder,
    view: RuleView,
    activeSender: ReminderSender,
    now: string
  ): Promise<{ patch: ReminderPatch; sent: boolean }> => {
    const rule = byId.get(row.ruleId) as ReminderRuleDefinition;
    const skipped = (
      reason: string | null
    ): { patch: ReminderPatch; sent: boolean } => ({
      patch: {
        outboundStage: row.stage,
        outboundStatus: reason === null ? null : "skipped",
        outboundError: reason,
      },
      sent: false,
    });
    try {
      const daysLeft =
        row.dueDay === null ? null : daysBetween(today(now), row.dueDay);
      const draft = (
        rule.compose as NonNullable<ReminderRuleDefinition["compose"]>
      )({ reminder: row, daysLeft, rule: view });
      if (draft === null) return skipped(null);
      if (draft.validUntil !== undefined && !isInstant(draft.validUntil)) {
        throw new TypeError(
          `rule ${row.ruleId}: validUntil must be an ISO 8601 UTC instant, received ${String(draft.validUntil)}`
        );
      }
      const validUntil =
        draft.validUntil ??
        (row.dueDay !== null && row.stage !== OVERDUE_STAGE
          ? endOfDay(row.dueDay, timeZone)
          : undefined);
      if (validUntil !== undefined && validUntil < now) {
        return skipped(texts.outboundExpired);
      }
      const message: OutboundMessage = {
        ...outboundOf(draft, row),
        ...(validUntil === undefined ? {} : { validUntil }),
        idempotencyKey: `reminder:${row.ruleId}:${row.key}:${row.stage}:${row.dueDay ?? ""}`,
      };
      const result = await activeSender.send(message);
      return {
        patch: {
          outboundStage: row.stage,
          outboundStatus: result.status,
          outboundError: result.reason ?? null,
        },
        sent: result.status !== "skipped",
      };
    } catch (error) {
      logger.warn("An outbound reminder message failed", {
        ruleId: row.ruleId,
        error: messageOf(error),
      });
      return {
        patch: {
          outboundStage: row.stage,
          outboundStatus: "failed",
          outboundError: fillText(texts.outboundFailed, {
            reason: messageOf(error),
          }),
        },
        sent: false,
      };
    }
  };

  /** What the gate is given for a delayed trigger's row. */
  const triggerOf = (row: Reminder): DelayedTrigger => {
    const split = row.key.indexOf(":");
    return {
      reminderId: row.id,
      topic: row.key.slice(0, split),
      key: row.key.slice(split + 1),
      title: row.title,
      detail: row.detail,
      target: row.target,
      recipient: row.data.recipient ?? null,
      vars: row.data.vars ?? {},
      scheduledAt: row.stage,
      fireAt: row.fireAt,
      idempotencyKey: `reminder:${DELAYED_RULE_ID}:${row.key}:${row.stage}`,
    };
  };

  /** Hands one delayed trigger to the gate; answers the patch that closes its row. */
  const fireOne = async (
    row: Reminder,
    now: string
  ): Promise<{ patch: ReminderPatch; fired: boolean }> => {
    const closing: ReminderPatch = {
      status: "resolved",
      snoozedUntil: null,
      closedAt: now,
      notifiedStage: row.stage,
      notifiedAt: now,
      outboundStage: row.stage,
      updatedAt: now,
    };
    if (gate === undefined) {
      logger.warn("A delayed trigger came due without a gate", {
        key: row.key,
      });
      return {
        patch: {
          ...closing,
          outboundStatus: "skipped",
          outboundError: texts.triggerNoGate,
        },
        fired: false,
      };
    }
    try {
      const result = await gate.fire(triggerOf(row));
      return {
        patch: {
          ...closing,
          outboundStatus: result.status,
          outboundError: result.reason ?? null,
        },
        fired: result.status !== "skipped",
      };
    } catch (error) {
      logger.warn("A delayed trigger failed", {
        key: row.key,
        error: messageOf(error),
      });
      return {
        patch: {
          ...closing,
          outboundStatus: "failed",
          outboundError: fillText(texts.triggerFailed, {
            reason: messageOf(error),
          }),
        },
        fired: false,
      };
    }
  };

  /**
   * Hands the delayed triggers to the gate outside the lock, so a gate that writes through the
   * service (`schedule`, `cancelScheduled`, `addTask`) does not wait for itself, and closes each
   * row after, under the lock, unless it was scheduled again meanwhile. While a row is with the
   * gate it is in `firing` (kept in memory only): a crash before the close fires it once more on
   * the next run, under the same idempotency key, rather than never.
   */
  const fireTriggers = async (
    triggers: readonly Reminder[],
    now: string,
    report: RunReport
  ): Promise<void> => {
    try {
      const results: { row: Reminder; patch: ReminderPatch }[] = [];
      for (const row of triggers) {
        const result = await fireOne(row, now);
        results.push({ row, patch: result.patch });
        if (result.fired) report.fired += 1;
      }
      await lock(async () => {
        const closed = new Map<ReminderId, ReminderPatch>();
        for (const { row, patch } of results) {
          const current = await store.get(row.id);
          // Scheduled again while the gate had it: the new wait stays.
          if (current === null || current.stage !== row.stage) continue;
          addUpdate(closed, row.id, patch);
        }
        if (closed.size > 0) await store.apply({ updates: updatesOf(closed) });
      });
    } finally {
      for (const row of triggers) firing.delete(row.id);
    }
  };

  const deliver = async (report: RunReport): Promise<void> => {
    const now = clock();
    const settings = await loadSettings();
    const views = await loadViews();
    const triggers: Reminder[] = [];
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
      const outbound: { row: Reminder; view: RuleView }[] = [];
      for (const row of fired) {
        if (row.ruleId === DELAYED_RULE_ID) {
          // A delayed trigger goes to the gate, not to the desktop or the sender. Runs take
          // turns, so no other run has it with the gate now.
          firing.add(row.id);
          triggers.push(row);
          continue;
        }
        const view = views.get(row.ruleId);
        addUpdate(updates, row.id, {
          notifiedStage: row.stage,
          notifiedAt: now,
          updatedAt: now,
        });
        if (settings.desktop && (view?.desktop ?? true)) desktop.push(row);
        if (
          sender !== undefined &&
          view?.outbound === true &&
          row.outboundStage !== row.stage
        ) {
          outbound.push({ row, view });
        }
      }
      if (updates.size > 0) await store.apply({ updates: updatesOf(updates) });
      report.notified += fired.filter(
        (row) => row.ruleId !== DELAYED_RULE_ID
      ).length;
      await notifyFired(desktop, views, settings, now);
      const sent = new Map<ReminderId, ReminderPatch>();
      for (const { row, view } of outbound) {
        const result = await sendOne(row, view, sender as ReminderSender, now);
        addUpdate(sent, row.id, result.patch);
        if (result.sent) report.sent += 1;
      }
      if (sent.size > 0) await store.apply({ updates: updatesOf(sent) });
    });
    if (triggers.length > 0) await fireTriggers(triggers, now, report);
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
        sent: 0,
        digest: false,
        purged: 0,
        fired: 0,
      };
      if (ids.length > 0) await evaluate(ids, report);
      await syncManuals(report);
      await deliver(report);
      await digestIfDue(report);
      await purgeIfDue(report);
      if (
        report.inserted +
          report.updated +
          report.notified +
          report.purged +
          report.fired >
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

  const assertTitle = (title: unknown): string => {
    if (typeof title !== "string" || title.trim() === "") {
      throw refuse("titleRequired", "title");
    }
    return title.trim().slice(0, MAX_TEXT);
  };

  const assertDue = (dueAt: unknown): string => {
    if (!isInstant(dueAt)) throw refuse("dueRequired", "dueAt");
    return dueAt;
  };

  const assertTarget = (target: unknown): ReminderTarget | null => {
    if (target === undefined || target === null) return null;
    if (!isReminderTarget(target)) throw refuse("invalidTarget", "target");
    return { type: target.type, id: target.id };
  };

  const assertDueDate = (dueDate: unknown): string | null => {
    if (dueDate === undefined || dueDate === null) return null;
    if (!isCalendarDate(dueDate)) throw refuse("invalidDate", "dueDate");
    return dueDate;
  };

  const textOf = (value: unknown): string =>
    typeof value === "string" ? value.trim().slice(0, MAX_TEXT) : "";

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

  /**
   * The decision write of a rule's row. A delayed trigger's row is this computer's alone: its
   * snooze, done (a cancel) or note travels nowhere.
   */
  const decided = (
    row: Reminder,
    decision: DecisionWrite
  ): Pick<ReminderChanges, "decisions"> =>
    row.ruleId === DELAYED_RULE_ID ? {} : { decisions: [decision] };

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
      return update(id, fields, decided(row, decisionFrom(row, fields)));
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
          assertResultNote(task, "");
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
      return update(id, closed, decided(row, decisionFrom(row, closed)));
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
      return update(id, patch, decided(row, decisionFrom(row, fields)));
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
            outboundStage: null,
            outboundStatus: null,
            outboundError: null,
            data: {},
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
        return update(
          id,
          patch,
          decided(
            row,
            decisionFrom(row, {
              status: row.status === "resolved" ? "open" : row.status,
              snoozedUntil: row.snoozedUntil,
              closedAt: row.status === "done" ? row.closedAt : null,
              note: patch.note ?? row.note,
            })
          )
        );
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

  const assertKind = (kind: unknown): string | null => {
    if (kind === undefined || kind === null) return null;
    if (typeof kind === "string" && kind.trim() === "") return null;
    if (!isTaskKind(kind)) throw refuse("invalidKind", "kind");
    return kind;
  };

  /** Refuses to complete a task whose type needs a result note without one. */
  const assertResultNote = (task: Pick<Task, "kind">, note: string): void => {
    if (
      note === "" &&
      typeof task.kind === "string" &&
      kinds.get(task.kind)?.resultNoteRequired === true
    ) {
      throw refuse("resultNoteRequired", "resultNote");
    }
  };

  /**
   * Refuses an open task of a one-open-per-record type next to another open one of the type on
   * the same record (tasks about no record count as one record).
   */
  const assertSingleOpen = async (
    task: Pick<Task, "kind" | "target"> & { id?: TaskId }
  ): Promise<void> => {
    if (
      typeof task.kind !== "string" ||
      kinds.get(task.kind)?.singleOpen !== true
    ) {
      return;
    }
    const open = await store.tasks({
      status: "open",
      kind: task.kind,
      ...(task.target === null
        ? { withoutTarget: true }
        : { target: task.target }),
      limit: 2,
    });
    const other = open.items.find((item) => item.id !== task.id);
    if (other !== undefined) {
      throw reminderError(texts, "taskAlreadyOpen", {
        fields: [{ field: "kind", message: texts.errors.taskAlreadyOpen }],
        details: { taskId: other.id },
      });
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
      const values: TaskFields & { kind: string | null } = {
        title: assertTitle(input.title),
        description: textOf(input.description),
        kind: assertKind(input.kind),
        target: assertTarget(input.target),
        assigneeUserId:
          typeof input.assigneeUserId === "string" &&
          input.assigneeUserId !== ""
            ? input.assigneeUserId
            : null,
        dueDate: assertDueDate(input.dueDate),
        status: "open",
        resultNote: "",
        closedAt: null,
        createdBy: actor(),
      };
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
    const patch: Partial<TaskFields> = {};
    if (change.title !== undefined) patch.title = assertTitle(change.title);
    if (change.description !== undefined) {
      patch.description = textOf(change.description);
    }
    if (change.kind !== undefined) patch.kind = assertKind(change.kind);
    if (change.target !== undefined) patch.target = assertTarget(change.target);
    if (change.assigneeUserId !== undefined) {
      patch.assigneeUserId =
        change.assigneeUserId === "" ? null : change.assigneeUserId;
    }
    if (change.dueDate !== undefined) {
      patch.dueDate = assertDueDate(change.dueDate);
    }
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
                assertResultNote(task, note);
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

  // ---------------------------------------------------------------- delayed triggers

  /** The inbox key of a delayed trigger, its topic and key checked. */
  const triggerKey = (caller: string, topic: unknown, key: unknown): string => {
    if (!isTaskKind(topic)) {
      throw new RangeError(
        `${caller}: topic must be lower-case letters, digits, ".", "-" and "_" (at most 64), received ${JSON.stringify(topic)}`
      );
    }
    if (
      typeof key !== "string" ||
      key.trim() === "" ||
      key.length > MAX_TRIGGER_KEY
    ) {
      throw new RangeError(
        `${caller}: key must be a non-empty text of at most ${String(MAX_TRIGGER_KEY)} characters, received ${JSON.stringify(key)}`
      );
    }
    return `${topic}:${key}`;
  };

  const assertVars = (
    vars: unknown
  ): Readonly<Record<string, string | number>> | undefined => {
    if (vars === undefined) return undefined;
    if (
      typeof vars !== "object" ||
      vars === null ||
      Array.isArray(vars) ||
      !Object.values(vars).every(
        (value) =>
          typeof value === "string" ||
          (typeof value === "number" && Number.isFinite(value))
      )
    ) {
      throw new TypeError(
        "schedule: vars must be an object of texts and finite numbers"
      );
    }
    return { ...(vars as Record<string, string | number>) };
  };

  /** A trigger's recipient, checked, its phone kept as E.164 (ORTAK §6). */
  const recipientOf = (recipient: unknown): OutboundRecipient | undefined => {
    if (recipient === undefined) return undefined;
    if (typeof recipient !== "object" || recipient === null) {
      throw new TypeError("schedule: recipient must be an object");
    }
    const copy = { ...(recipient as OutboundRecipient) };
    if (copy.phone !== undefined) {
      const phone = normalizePhone(copy.phone);
      if (phone === undefined) {
        throw new TypeError(
          `schedule: recipient.phone must be a Turkish phone number, received ${JSON.stringify(copy.phone)}`
        );
      }
      copy.phone = phone;
    }
    return copy;
  };

  /** A delayed trigger's row of a rule key, if there is one. */
  const triggerRow = async (key: string): Promise<Reminder | undefined> =>
    (await store.rowsOfRule(DELAYED_RULE_ID)).find((row) => row.key === key);

  /** Whether a delayed trigger's row is still waiting (not with the gate, not closed). */
  const isWaiting = (row: Reminder): boolean =>
    !firing.has(row.id) &&
    (row.status === "snoozed" ||
      (row.status === "open" && row.notifiedStage !== row.stage));

  const schedule = async (input: DelayedTriggerInput): Promise<Reminder> => {
    if (gate === undefined) {
      throw new RangeError(
        "schedule: the service has no gate to hand the trigger to"
      );
    }
    const key = triggerKey("schedule", input.topic, input.key);
    const { delayMinutes } = input;
    if (
      !Number.isInteger(delayMinutes) ||
      delayMinutes < 0 ||
      delayMinutes > MAX_DELAY_MINUTES
    ) {
      throw new RangeError(
        `schedule: delayMinutes must be whole minutes from 0 to ${String(MAX_DELAY_MINUTES)}, received ${String(delayMinutes)}`
      );
    }
    const title = assertTitle(input.title);
    const target = assertTarget(input.target);
    const vars = assertVars(input.vars);
    const recipient = recipientOf(input.recipient);
    const id = await lock(async () => {
      const now = clock();
      const fireAt = later(now, delayMinutes * MINUTE_MS);
      const fields = {
        title,
        detail: textOf(input.detail),
        severity: "info" as const,
        status: "open" as const,
        stage: now,
        dueDay: null,
        dueAt: fireAt,
        fireAt,
        sortAt: fireAt,
        snoozedUntil: null,
        notifiedStage: null,
        notifiedAt: null,
        outboundStage: null,
        outboundStatus: null,
        outboundError: null,
        target,
        recurrence: null,
        data: {
          ...(recipient === undefined ? {} : { recipient }),
          ...(vars === undefined ? {} : { vars }),
        },
        updatedAt: now,
        closedAt: null,
      };
      const existing = await triggerRow(key);
      if (existing !== undefined) {
        await store.apply({ updates: [{ id: existing.id, patch: fields }] });
        return existing.id;
      }
      const rowId = reminderId();
      await store.apply({
        inserts: [
          {
            ...fields,
            id: rowId,
            ruleId: DELAYED_RULE_ID,
            key,
            note: "",
            createdAt: now,
          },
        ],
      });
      return rowId;
    });
    emit();
    return mustGet(id);
  };

  const cancelScheduled = async (
    topic: string,
    key: string
  ): Promise<boolean> => {
    const rowKey = triggerKey("cancelScheduled", topic, key);
    const cancelled = await lock(async () => {
      const row = await triggerRow(rowKey);
      if (row === undefined || !isWaiting(row)) return false;
      const now = clock();
      await store.apply({
        updates: [
          {
            id: row.id,
            patch: {
              status: "resolved",
              snoozedUntil: null,
              closedAt: now,
              updatedAt: now,
            },
          },
        ],
      });
      return true;
    });
    if (cancelled) emit();
    return cancelled;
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
        outbound: null,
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
    schedule,
    cancelScheduled,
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
export { createReminderService, DELAYED_RULE_ID, TASK_RULE_ID };
