# @handijitcom/domain-reminder

> Formerly `@handijit/domain-reminder` 0.4.2 (unpublished); see [Migrating](#migrating-from-handijitdomain-reminder).

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-reminder.svg)](https://www.npmjs.com/package/@handijitcom/domain-reminder)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-reminder.svg)](./LICENSE)

Reminders and tasks for Han Dijit's desktop programs (the service engine's `messaging` task
part and the reminder lists of `recall`): a **rule engine** for date, threshold and recurring
rules fed by the program's own queries, the user's **decisions** (done, snoozed, a note) and
**own reminders** as synced records, **tasks** with a type, an assignee, a due date and a
**result note required by type**, one open task per record and type, **follow-ups** (customers
to call again, for the salon and practice engines), an inbox
rebuilt on every computer, grouped **desktop notifications**, a **daily digest** on the desktop, SQLite tables
and React panels built from `@handijitcom/ui`. Offline, no server.

- **On the data contract.** `reminder_rule`, `reminder_decision`, `reminder_manual`,
  `reminder_task`, `reminder_followup_rule` and `reminder_followup` are main tables (UUIDv7, `version` as the optimistic lock, ISO 8601 times,
  soft delete, the journal), written through data's record store; `reminder_item` (the inbox)
  and `reminder_state` are this computer's own. A record reference is polymorphic:
  `<short name>.<entity>` (`party.account`, `workorder.work_order`). Two schema steps.
- **Refusals by the contract (ORTAK §10).** `ReminderError` is data's `ServiceError`: its
  `code` is `INVALID`, `NOT_FOUND`, `WRONG_STATUS`, `BLOCKED` or `CONFLICT`, its
  `details.reason` names the refusal (`resultNoteRequired`, `taskAlreadyOpen` …); a stale task
  version is data's `VERSION_CONFLICT`. A programmer's mistake is a `TypeError` or `RangeError`.
- **Nothing leaves the computer.** A reminder reaches the user through the inbox and the
  desktop notifications only; the package sends no message.
- **Shared code.** Calendar arithmetic and time zones from `@handijitcom/date`, repetitions
  from `@handijitcom/recurrence`, search folding from `@handijitcom/data`.
- **Five entries by process**, each built alone (ESM + CJS + types), each within a gzip budget.
- **Tests at 100 %** statements, branches, functions and lines.

## Requirements

Node 24 or later (`node:sqlite`); Electron's main, utility and renderer processes. The `/react`
entry needs React 19 and `@handijitcom/ui` 3.25 or later.

## Installation

```sh
npm install @handijitcom/domain-reminder @handijitcom/app-kit @handijitcom/data \
  @handijitcom/date @handijitcom/recurrence @handijitcom/tr
# the panels:
npm install @handijitcom/ui react react-dom
```

Import the stylesheet after ui's: `import "@handijitcom/domain-reminder/styles.css";`.

## Quick start

```ts
// --- the data process ---
migrateReminderSchema(db); // a step of the program's migration chain, after migrateDataTables
const service = createReminderService({
  store: createSqliteReminderStore({ context: createDataContext(db) }),
  rules: [
    { id: "stock.expiry", title: "Son kullanma tarihi", kind: "date", source: "expiry", offsets: [30, 7, 0] },
    { id: "stock.critical", title: "Kritik stok", kind: "threshold", source: "critical" },
  ],
  sources: { expiry: expiringLots, critical: productsUnderLevel },
  taskKinds: [
    { id: "feedback.complaint", resultNoteRequired: true },
    { id: "feedback.call", resultNoteRequired: true },
    { id: "approval.unanswered", singleOpen: true },
  ],
  tasks: true,
  timeZone: company.timeZone,
});
setInterval(() => void service.run(), 60_000);
serveServiceOverIpc({ channel: "reminder", dispatch: createReminderDispatcher(service, { readOnly }) });

// --- main ---
const notifier = createElectronNotifier({ Notification, onClick: showReminderPanel });

// --- the page ---
const client = createReminderClient(ipcInvoke(ipcRenderer, "reminder"));
<ReminderPanel api={client} onOpen={openRecord} />;
<TaskPanel api={client} target={{ type: "workorder.work_order", id }} />;
```

For an engine's migration chain, `REMINDER_MODULE` (same entry) declares the module as
`@handijitcom/engine-kit`'s `defineEngineModule` takes it: `reminder`, layer `domain`, its tables
and steps, nothing before it but `data` and `enginekit`.

## Follow-ups

Whom to call again, why and when. The engine registers its triggers; the package keeps the rules,
opens each follow-up once and works it through its calls. It answers synchronously, inside the
engine's own transaction, and sends nothing: the row's ready text is the engine's (app-kit's
`WhatsAppDialog`), a printed list is doc-template's `callListTemplate`.

```ts
import { createFollowupService } from "@handijitcom/domain-reminder/sqlite";

const followups = createFollowupService({
  context,
  triggers: [
    // The whole current set on each scan: what is no longer found closes by itself.
    {
      id: "no_visit",
      find: ({ rule, today }) => clientsAwayFor(rule.params, today),
    },
    // Fired by an event; the scan leaves these alone.
    { id: "encounter_closed" },
  ],
  isSubjectActive: (client) => mayBeCalled(client.id),
  timeZone: company.timeZone,
});
followups.rules.seed([
  {
    code: "no_visit",
    name: "Uzun süredir gelmeyen",
    trigger: "no_visit",
    params: { days: 180 },
  },
]);
followups.scan(); // at night and at start-up: { added, reopened, closed, failed }
followups.open(rule.id, {
  subject: client,
  anchor: encounter,
  dueOn: "2027-03-22",
});
followups.result(id, version, { outcome: "unreachable" }); // retry, or closed on the last attempt

// domain-party's hook, inside its merge:
onAccountMerge: (fromId, toId) =>
  followups.moveSubject("party.account", fromId, toId);
```

- **Key.** One follow-up per rule, `subject` (the customer), `anchor` (the source record) and
  `variant` (a body region, a step's day). The due day is not in the key: when it moves, the
  untouched follow-up moves with it. An engine with several days for one source record names the
  day or the step in `variant`.
- **Status.** `open`, `retry` and `contacted` are live; `booked`, `dismissed` and `closed` are
  finished. `closeReason` says why one is closed: `resolved` and `subject` are the scan's and are
  taken back when it finds the follow-up again; `attempts` and `manual` stay.
- **Days.** `dueOn` is the first day, `nextOn` the day to call (moved by a postponement or an
  unanswered call); lists filter by `until`.
- **Merge.** `moveSubject` is the one call for a merged record: it also moves the tasks, the own
  reminders and the reminder decisions, in the same transaction. What either card had silenced
  (done, snoozed, declined) stays silenced. A decision is found by its key, so a rule's candidate
  key must hold the record's id (`account:<id>`) to follow it. Pass the engine's `taskKinds` when
  it has `singleOpen` types. An engine without follow-ups makes the service with `triggers: []`.
- **Failure.** A trigger that throws rolls back its own rule and is reported in `failed`.
- **Screen.** `/react`'s `FollowupResultDialog` asks for the result, the day to call again and a
  note.

## Entries

| Entry                          | Runs in          | Holds                                                                                                                                            | Peers it needs                  |
| ------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `@handijitcom/domain-reminder` | every process    | types, texts, `ReminderError`, the rule engine, the inbox decisions, the digest, `createReminderService`, client, dispatcher                     | app-kit, data, date, recurrence |
| `/sqlite`                      | the data process | `REMINDER_TABLES`, `REMINDER_SCHEMA_SQL`, `migrateReminderSchema`, `createSqliteReminderStore`, `createTaskService`, `createFollowupService`     | app-kit, data, date             |
| `/electron`                    | main             | `createElectronNotifier` (Electron's `Notification` passed in)                                                                                   | —                               |
| `/react`                       | the renderer     | `ReminderPanel`, `TaskPanel`, `FollowupResultDialog`, `ReminderForm`, `ReminderRuleSettings`, `ReminderGeneralSettings`, `ReminderTextsProvider` | app-kit, data, date, ui, react  |
| `/testing`                     | tests            | `createMemoryReminderStore`, `createFakeClock`, `createFakeNotifier`                                                                             | data                            |

## Semantics

- **Rules.** A `date` rule reminds `offsets` days before a candidate's due day, on it and,
  with `overdue`, after it; each offset reached is a stage (`d30`, `d7`, `d0`, `overdue`) that
  notifies again. A `threshold` reminder (`threshold`) lives while its candidate is there. A
  `recurring` rule makes one reminder per occurrence of a `@handijitcom/recurrence` calendar
  rule. A source answers the whole current set; a missing candidate resolves its reminder, a
  source that throws changes nothing.
- **Decisions travel, the inbox does not.** Done, snooze and a note are synced records keyed by
  rule and candidate; the inbox is rebuilt from the rules on every computer. A status holds for
  its due day, a snooze also for its stage and time.
- **Days** ("today", stages, the notification and digest times) are taken in the company's
  time zone (ORTAK §5).
- **Tasks.** `completeTask` of a type with `resultNoteRequired` needs a note (also marking its
  reminder done); cancelling needs none. `singleOpen` keeps one open task of the type per
  record (`CONFLICT`, the open task's id in `details.taskId`). The service answers with
  promises (its store may sit behind IPC); an engine that writes tasks inside its own SQLite
  transaction uses `createTaskService` from `/sqlite` instead: the same task methods and rules,
  answered synchronously over `createSqliteReminderStore`. The task rule's reminders follow on
  the reminder service's next run (`onChange` tells when to run it).

## Refusals

| Reason (`details.reason`)                                                                                                                                                       | Code           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `titleRequired`, `dueRequired`, `invalidDate`, `invalidTarget`, `invalidKind`, `resultNoteRequired`, `followupDayPast`, `followupTrigger`, `followupRuleName`, `followupNumber` | `INVALID`      |
| `notFound`, `taskNotFound`, `followupNotFound`, `followupRuleNotFound`                                                                                                          | `NOT_FOUND`    |
| `taskClosed`, `followupClosed`                                                                                                                                                  | `WRONG_STATUS` |
| `notOwn` (a rule's reminder cannot be edited or deleted)                                                                                                                        | `BLOCKED`      |
| `taskAlreadyOpen`                                                                                                                                                               | `CONFLICT`     |

## Migrating from `@handijit/domain-reminder`

No program used 0.4.2, so there is no data migration.

| 0.4.2                                                                                          | 1.0.0                                                                        |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `Hatirlatma*`, `HATIRLATMA_*`, `hatirlatma*` names                                             | `Reminder*`, `REMINDER_*`, `reminder*`                                       |
| tables `hatirlatma_*`, module `hatirlatma`                                                     | `reminder_*`, `reminder`                                                     |
| `HATIRLATMA_SCHEMA_V1_SQL` + version 2 step                                                    | `REMINDER_SCHEMA_SQL`, `REMINDER_SCHEMA_STEPS` (version 1)                   |
| error codes `TITLE_REQUIRED` … `TASK_ALREADY_OPEN`                                             | contract codes + `details.reason` (`titleRequired` … `taskAlreadyOpen`)      |
| stages `g<n>`, `gecikti`, `esik`                                                               | `d<n>`, `overdue`, `threshold`                                               |
| rule id `hatirlatma.gorev`                                                                     | `reminder.task`                                                              |
| channel `eposta`                                                                               | `email`                                                                      |
| own `Recurrence` (`every`, `monthDay`, `until`), `assertRecurrence`, `next/previousOccurrence` | `@handijitcom/recurrence`'s `CalendarRule` (`frequency`, `monthDays`, `end`) |
| `Task.kind` optional                                                                           | `Task.kind: string \| null`                                                  |
| `createHatirlatmaClient`, `asHatirlatmaClient`, `createHatirlatmaDispatcher`                   | `createReminderClient`, `asReminderClient`, `createReminderDispatcher`       |

## Contributing

`npm run verify` runs lint (with Prettier), the architecture check, the typecheck, the tests
with coverage, the build, the build checks, the size budgets, publint, attw and the smoke test
of the packed tarball.

## Releasing

A push to `master` with a version not yet on npm publishes it (`.github/workflows/publish.yml`).

## License

MIT
