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
npm install --ignore-scripts --no-audit --no-fund --loglevel=error \
  "$TARBALL" @handijitcom/app-kit@^2.0.0 "@handijitcom/electron@^1.6.2" "@handijitcom/program-identity@^2.0.1" "@handijitcom/subscription@^1.2.1" @handijitcom/data@^2.1.0 \
  @handijitcom/date@^1.0.0 @handijitcom/recurrence@^1.0.0 @handijitcom/tr@^1.1.0 \
  @handijitcom/ui@^4.0.0 react@^19.0.0 react-dom@^19.0.0

test -f node_modules/@handijitcom/domain-reminder/build/styles.css

cat > esm.mjs <<'JS'
import { createReminderService, REFUSAL_CODES } from "@handijitcom/domain-reminder";
import { REMINDER_SCHEMA_VERSION } from "@handijitcom/domain-reminder/sqlite";
import { createElectronNotifier } from "@handijitcom/domain-reminder/electron";
import { TaskPanel } from "@handijitcom/domain-reminder/react";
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
if (REFUSAL_CODES.taskAlreadyOpen !== "CONFLICT" || REMINDER_SCHEMA_VERSION !== 1)
  throw new Error("ESM: the refusals or the schema are broken");
if (typeof createElectronNotifier !== "function" || typeof TaskPanel !== "function")
  throw new Error("ESM: the electron or react entry is broken");
store.close();
console.log("@handijitcom/domain-reminder, /sqlite, /electron, /react, /testing: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { REMINDER_TEXTS, TASK_RULE_ID } = require("@handijitcom/domain-reminder");
const { REMINDER_TABLES } = require("@handijitcom/domain-reminder/sqlite");
const { createElectronNotifier } = require("@handijitcom/domain-reminder/electron");
const { ReminderPanel } = require("@handijitcom/domain-reminder/react");
const { createFakeSender } = require("@handijitcom/domain-reminder/testing");

if (REMINDER_TEXTS.panelTitle !== "Hatırlatmalar" || TASK_RULE_ID !== "reminder.task")
  throw new Error("CJS: the pure entry is broken");
if (REMINDER_TABLES.task.name !== "reminder_task") throw new Error("CJS: the sqlite entry is broken");
if (typeof createElectronNotifier !== "function" || typeof ReminderPanel !== "function")
  throw new Error("CJS: the electron or react entry is broken");
if (createFakeSender().sent.length !== 0) throw new Error("CJS: the testing entry is broken");
console.log("@handijitcom/domain-reminder, /sqlite, /electron, /react, /testing: CJS OK");
JS

node esm.mjs
node cjs.cjs
