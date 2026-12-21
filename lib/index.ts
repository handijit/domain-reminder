// The pure entry: the rule engine (stages, evaluation, reconciliation), the inbox decisions,
// the tasks, the daily digest, the settings, the texts, the refusals, the
// reminder service over an injected store and its client and dispatcher over @handijitcom/data's
// service bridge. It imports neither `node:*` nor Electron nor React, so it loads in Electron's
// main process, the data process, a renderer and Node alike. The other entries reach it by this
// published name, so a program holds one copy of the engine.
export {
  asReminderClient,
  createReminderClient,
  createReminderDispatcher,
  REMINDER_ERROR_REVIVERS,
  REMINDER_METHODS,
  REMINDER_WRITE_METHODS,
} from "./shared/client/reminder-client";
export type { ReminderClient } from "./shared/client/reminder-client";
export { buildDigest } from "./shared/digest/digest";
export type { Digest } from "./shared/digest/digest";
export {
  dateStage,
  evaluateRule,
  OVERDUE_STAGE,
  THRESHOLD_STAGE,
} from "./shared/engine/evaluate";
export type {
  DateStage,
  EvaluatedReminder,
  EvaluationClock,
} from "./shared/engine/evaluate";
export {
  decidedStatus,
  MERGED_STAGE,
  reconcileManuals,
  reconcileRule,
} from "./shared/engine/reconcile";
export type { DecidedStatus, Reconciliation } from "./shared/engine/reconcile";
export { graver, severityRank } from "./shared/engine/severity";
export {
  isReminderError,
  REFUSAL_CODES,
  refusalOf,
  ReminderError,
  reminderError,
  reviveReminderError,
} from "./shared/errors/reminder-error";
export type {
  ReminderErrorCode,
  ReminderRefusal,
} from "./shared/errors/reminder-error";
export {
  FOLLOWUP_LIVE_STATUSES,
  FOLLOWUP_STATUS_TONES,
} from "./shared/followup/status";
export { dueLabel, isOverdue } from "./shared/inbox/due-label";
export { normalizeQuery, normalizeTaskQuery } from "./shared/inbox/query";
export type {
  NormalizedQuery,
  NormalizedTaskQuery,
} from "./shared/inbox/query";
export { snoozePresets } from "./shared/inbox/snooze";
export type { SnoozePreset } from "./shared/inbox/snooze";
export {
  defineReminderRules,
  isOffsetList,
  ruleView,
  sortOffsets,
} from "./shared/rules/rules";
export {
  createReminderService,
  TASK_RULE_ID,
} from "./shared/service/reminder-service";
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
} from "./shared/service/reminder-service";
export { createTaskService } from "./shared/service/task-service";
export type {
  TaskService,
  TaskServiceOptions,
  TaskStore,
} from "./shared/service/task-service";
export {
  assertSettingsPatch,
  DEFAULT_SETTINGS,
  readSettings,
} from "./shared/settings/settings";
export { REMINDER_TEXTS } from "./shared/texts/reminder.texts";
export type {
  ReminderTextOverrides,
  ReminderTexts,
} from "./shared/texts/reminder.texts";
export { isReminderTarget } from "./shared/validation/target";
export type { ReminderApi, ReminderMethod } from "./types/api";
export type {
  Followup,
  FollowupCandidate,
  FollowupCloseReason,
  FollowupFindContext,
  FollowupId,
  FollowupInput,
  FollowupOutcome,
  FollowupPage,
  FollowupQuery,
  FollowupResult,
  FollowupRule,
  FollowupRuleId,
  FollowupRuleInput,
  FollowupRulePatch,
  FollowupRuleSeed,
  FollowupScanReport,
  FollowupStatus,
  FollowupTrigger,
} from "./types/followup";
export type {
  DecisionId,
  ManualReminderId,
  ReminderId,
  TaskId,
} from "./types/ids";
export type { ReminderNotification, ReminderNotifier } from "./types/notify";
export type {
  Reminder,
  ReminderCounts,
  ReminderPage,
  ReminderQuery,
  ReminderStatus,
  ReminderTarget,
  ReminderView,
  Severity,
} from "./types/reminder";
export type {
  ReminderCandidate,
  ReminderRuleDefinition,
  ReminderSource,
  RuleSettings,
  RuleSettingsPatch,
  RuleView,
  SourceContext,
} from "./types/rule";
export type { ReminderSettings } from "./types/settings";
export type {
  DecisionStatus,
  DecisionWrite,
  ManualFields,
  ManualReminder,
  ManualStatus,
  MaybePromise,
  NewReminder,
  RecordWrite,
  ReminderChanges,
  ReminderDecision,
  ReminderPatch,
  ReminderStore,
  SyncReminderStore,
  TaskFields,
} from "./types/store";
export type {
  Task,
  TaskInput,
  TaskKindDefinition,
  TaskListQuery,
  TaskPage,
  TaskPatch,
  TaskQuery,
  TaskStatus,
} from "./types/task";
