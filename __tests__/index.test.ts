import { describe, expect, test } from "vitest";

import * as electron from "../lib/electron";
import * as pure from "../lib/index";
import * as sqlite from "../lib/sqlite";
import * as testing from "../lib/testing";

// The entries' surfaces: the names each one exports (the barrels are measured here).
describe("entries", () => {
  test("export their names", () => {
    expect(Object.keys(pure).sort()).toEqual(
      [
        "DEFAULT_SETTINGS",
        "FOLLOWUP_LIVE_STATUSES",
        "FOLLOWUP_STATUS_TONES",
        "MERGED_STAGE",
        "OVERDUE_STAGE",
        "REFUSAL_CODES",
        "REMINDER_ERROR_REVIVERS",
        "REMINDER_METHODS",
        "REMINDER_TEXTS",
        "REMINDER_WRITE_METHODS",
        "ReminderError",
        "TASK_RULE_ID",
        "THRESHOLD_STAGE",
        "asReminderClient",
        "assertSettingsPatch",
        "buildDigest",
        "createReminderClient",
        "createReminderDispatcher",
        "createReminderService",
        "createTaskService",
        "dateStage",
        "decidedStatus",
        "defineReminderRules",
        "dueLabel",
        "evaluateRule",
        "graver",
        "isOffsetList",
        "isOverdue",
        "isReminderError",
        "isReminderTarget",
        "normalizeQuery",
        "normalizeTaskQuery",
        "readSettings",
        "reconcileManuals",
        "reconcileRule",
        "refusalOf",
        "reminderError",
        "reviveReminderError",
        "ruleView",
        "severityRank",
        "snoozePresets",
        "sortOffsets",
      ].sort()
    );
    expect(pure.TASK_RULE_ID).toBe("reminder.task");
    expect(Object.keys(sqlite).sort()).toEqual(
      [
        "REMINDER_MODULE",
        "REMINDER_SCHEMA_SQL",
        "REMINDER_SCHEMA_STEPS",
        "REMINDER_SCHEMA_VERSION",
        "REMINDER_TABLES",
        "createFollowupService",
        "createSqliteReminderStore",
        "createTaskService",
        "migrateReminderSchema",
        "reminderSchemaVersion",
      ].sort()
    );
    expect(Object.keys(electron)).toEqual(["createElectronNotifier"]);
    expect(Object.keys(testing).sort()).toEqual([
      "createFakeClock",
      "createFakeNotifier",
      "createMemoryReminderStore",
    ]);
  });
});
