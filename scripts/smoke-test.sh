#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers, loads every entry by its
# published name as an ES module and as CommonJS, and runs a rule, a task with its result note and
# the panel's words through them. Run it after `npm run build`. Network access is needed for the
# peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npx --prefix "$ROOT" handijit-smoke-install "$ROOT" --tarball "$TARBALL" @handijitcom/app-kit \
  @handijitcom/data @handijitcom/date @handijitcom/recurrence @handijitcom/tr @handijitcom/ui \
  react react-dom

test -f node_modules/@handijitcom/domain-reminder/build/styles.css

cat > esm.mjs <<'JS'
import { createReminderService, REFUSAL_CODES } from "@handijitcom/domain-reminder";
import { createFollowupService, REMINDER_SCHEMA_VERSION } from "@handijitcom/domain-reminder/sqlite";
import { createElectronNotifier } from "@handijitcom/domain-reminder/electron";
import { FollowupResultDialog, TaskPanel } from "@handijitcom/domain-reminder/react";
import { createFakeClock, createMemoryReminderStore } from "@handijitcom/domain-reminder/testing";

const clock = createFakeClock("2026-11-12T07:00:00.000Z");
const store = createMemoryReminderStore({ now: clock.ms });
const service = createReminderService({
  store,
  now: clock.now,
  rules: [{ id: "stock.critical", title: "Kritik stok", kind: "threshold", source: "critical" }],
  sources: { critical: () => [{ key: "p1", title: "Ürün" }] },
  taskKinds: [{ id: "feedback.complaint", resultNoteRequired: true }],
});
const report = await service.run();
if (report.inserted !== 1 || (await service.counts()).due !== 1) throw new Error("ESM: the rule engine is broken");
const task = await service.addTask({ title: "Şikâyet", kind: "feedback.complaint" });
const refused = await service.completeTask(task.id, 1).catch((error) => error);
if (refused.code !== "INVALID" || refused.details.reason !== "resultNoteRequired")
  throw new Error("ESM: the result note rule is broken");
if (REFUSAL_CODES.taskAlreadyOpen !== "CONFLICT" || REMINDER_SCHEMA_VERSION !== 2)
  throw new Error("ESM: the refusals or the schema are broken");
if (typeof createElectronNotifier !== "function" || typeof TaskPanel !== "function" || typeof FollowupResultDialog !== "function")
  throw new Error("ESM: the electron or react entry is broken");
const client = { type: "party.account", id: task.id };
const followups = createFollowupService({
  context: store.context,
  triggers: [{ id: "lapsed", find: () => [{ subject: client, anchor: client, dueOn: "2026-11-12" }] }],
});
followups.rules.seed([{ code: "lapsed", name: "Ara verenler", trigger: "lapsed" }]);
if (followups.scan().added !== 1 || followups.scan().added !== 0 || followups.list().total !== 1)
  throw new Error("ESM: the follow-up scan is broken");
store.close();
console.log("@handijitcom/domain-reminder, /sqlite, /electron, /react, /testing: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { REMINDER_TEXTS, TASK_RULE_ID } = require("@handijitcom/domain-reminder");
const { REMINDER_TABLES } = require("@handijitcom/domain-reminder/sqlite");
const { createElectronNotifier } = require("@handijitcom/domain-reminder/electron");
const { ReminderPanel } = require("@handijitcom/domain-reminder/react");
const { createFakeNotifier } = require("@handijitcom/domain-reminder/testing");

if (REMINDER_TEXTS.panelTitle !== "Hatırlatmalar" || TASK_RULE_ID !== "reminder.task")
  throw new Error("CJS: the pure entry is broken");
if (REMINDER_TABLES.followup.name !== "reminder_followup") throw new Error("CJS: the sqlite entry is broken");
if (typeof createElectronNotifier !== "function" || typeof ReminderPanel !== "function")
  throw new Error("CJS: the electron or react entry is broken");
if (createFakeNotifier().shown.length !== 0) throw new Error("CJS: the testing entry is broken");
console.log("@handijitcom/domain-reminder, /sqlite, /electron, /react, /testing: CJS OK");
JS

node esm.mjs
node cjs.cjs
