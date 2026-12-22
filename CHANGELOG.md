# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.2.5] - 2026-12-22

### Changed

- `@handijitcom/app-kit` 8 is accepted beside 7: nothing this package uses changed in it.

## [2.2.4] - 2026-12-22

### Fixed

- No button of the package sends the form it stands in by itself: each says its type, and lint
  (`handijit/button-has-type`, `@handijitcom/config` 1.6) refuses one that does not.

## [2.2.3] - 2026-12-22

### Fixed

- `TaskPanel` takes its "Yeni görev" button away while the form is open, where pressing it did nothing, and puts the
  caret in the title.

## [2.2.2] - 2026-12-22

### Fixed

- While the program is read-only (app-kit's `ReadOnlyProvider`), `TaskPanel`, `ReminderPanel` and
  `ReminderForm` grey every button that writes and say why; opening a record and searching stay open.

## [2.2.1] - 2026-12-22

### Fixed

- `TaskPanel` and `ReminderPanel` leave the one primary button to the page: "Yeni görev", "Yeni
  hatırlatma" and the rows' actions are secondary; only the open task form's "Kaydet" is primary.
- `TaskPanel` without `assignees` no longer says "Atanmadı" on every row.
- The panels keep the page rhythm between the toolbar and the list, and the list has the small
  corner of a frame inside a card.

## [2.2.0] - 2026-12-22

### Added

- `FollowupService.moveSubject` moves everything the package keeps about a merged record in the one
  call: beside the follow-ups, the tasks, the own reminders, and the decisions and inbox rows of
  the reminders whose key names the record. A reminder done or snoozed on either side stays so,
  whatever day the merged record's reminder has; of two open tasks of a `singleOpen` type one is
  cancelled with a note (the new `taskKinds` option). `MERGED_STAGE`, the text `taskMergedNote`.

### Fixed

- Of two follow-ups that meet in a merge, one the user finished (booked, declined, closed by hand)
  stays even when the other was called later: a customer who said no is not called again.

## [2.1.0] - 2026-12-22

### Added

- **The follow-up core**: customers to call again. `/sqlite`'s `createFollowupService` keeps the
  rules over the triggers the engine registers (`FollowupTrigger`), scans them, and works each
  follow-up through its calls: `result` (reached, unreachable, booked, declined), `postpone`,
  `assign` (an employee, no user), `close`, `reopen`; the attempts are counted and the last
  unanswered one closes it. One follow-up per rule, customer, source record and variant, held by a
  unique index too, so a rescan never opens a second one.
- A customer's life: `isSubjectActive` and `closeSubject` (deleted, consent withdrawn),
  `moveSubject` (a merge, from domain-party's `onAccountMerge`) and `purgeSubject` (disposal).
- Schema step 2: `reminder_followup_rule` and `reminder_followup`. The existing tables do not change.
- `/react`: `FollowupResultDialog`. Pure entry: `FOLLOWUP_LIVE_STATUSES`, `FOLLOWUP_STATUS_TONES`,
  the follow-up types, texts and refusals.

### Changed

- The optional `@handijitcom/ui` peer starts at 3.25 (it has `FormDialog`).
- `/sqlite` also loads `@handijitcom/app-kit` and `@handijitcom/date`, which the package already
  required.

## [2.0.0] - 2026-12-19

### Removed

- The outbound message path, which existed only for the message add-on (D43: no add-ons):
  `ReminderSender` and the `Outbound*` types, the service's `sender` option and send step,
  `RunReport.sent`, a rule's `compose` and `outboundByDefault`, `RuleView.canSend` and
  `.outbound`, `RuleSettings.outbound`, a candidate's `recipient` and `vars`, the reminder's
  `outboundStage`, `outboundStatus`, `outboundError` and `data` (`ReminderData`,
  `OutboundStatus`), the settings switch "Mesajla da gönder" and its texts, and the testing
  entry's `createFakeSender`. Reminders reach the user through the inbox and the desktop
  notifications only.
- The delayed triggers, whose gate handed a message to the add-on: `schedule`,
  `cancelScheduled`, the service's `gate` option, `RunReport.fired`, `DELAYED_RULE_ID`,
  `DelayedTrigger`, `DelayedTriggerInput`, `ReminderTriggerGate` and their texts.
- In the one schema step (no installed database exists): `reminder_rule.outbound` and
  `reminder_item.outbound_stage`, `outbound_status`, `outbound_error` and `data`.
- The `@handijitcom/tr` peer (phones were normalised only for messages).

## [1.4.4] - 2026-12-19

### Changed

- Works with `@handijitcom/app-kit` 7 (peer `|| ^7.0.0`): the license-key model (D43) changes only
  a program's start, frame and settings, nothing this package uses.
- Doc comments name the license (not the trial or the subscription) as what makes the program read-only.

## [1.4.3] - 2026-12-18

### Changed

- Works with `@handijitcom/app-kit` 6 (peer `|| ^6.0.0`): Back is now the shell's (owner, 18 Dec 2026, S1).

## [1.4.2] - 2026-12-16

### Changed

- Accepts `@handijitcom/app-kit` 5 (peer `^1.0.0 || ^2.0.0 || ^3.0.0 || ^4.0.0 || ^5.0.0`): 5 changes only the program frame
  (D41: Eklentiler in the menu, the sign-in gate), nothing this package uses.

## [1.4.1] - 2026-12-15

### Changed

- Accepts `@handijitcom/app-kit` 4 (peer `^1.0.0 || ^2.0.0 || ^3.0.0 || ^4.0.0`): 4.0 removed only the feature
  switches and the menu limit, which this package never used.

## [1.4.0] - 2026-12-15

### Changed

- Accepts `@handijitcom/app-kit` 3 (peer `^1.0.0 || ^2.0.0 || ^3.0.0`); tests run
  against it. The smoke test installs the peers at the lockfile's versions
  (`@handijitcom/config`'s `handijit-smoke-install`).

## [1.3.0] - 2026-12-15

### Changed

- Accepts the new majors; tests and the smoke test run against ui 4 and app-kit 2. Peers:
  `@handijitcom/ui` `^3.20.0 || ^4.0.0` and `@handijitcom/app-kit` `^1.0.0 || ^2.0.0`.
- Reminder and task rows draw a warning in ui 4's `warning` tone (was `ink`).
- A service test no longer depends on the hour it runs (it failed between midnight and the
  notification time in Istanbul).

## [1.2.0] - 2026-12-13

### Added

- `createTaskService` (from `/sqlite`, also the pure entry): the reminder service's task
  methods answered synchronously over a synchronous store, for an engine that writes tasks
  inside its own SQLite transaction. The same rules (checked fields, a kind's result note, one
  open task per record, the version read, the same refusals); `onChange` after each write. The
  reminder service stays asynchronous because its store may live in another process.

## [1.1.0] - 2026-12-13

### Added

- `REMINDER_MODULE` from `/sqlite`: the module (`reminder`) for `@handijitcom/engine-kit`'s migration
  chain, so an engine declares it without an adapter.

## [1.0.0] - 2026-12-12

First release under the `@handijitcom` scope: previously `@handijit/domain-reminder` 0.4.2,
unpublished and used by no program, so the owner's decisions of 12 December 2026 are taken here:
English names, the `reminder_` prefix, the data contract's refusal codes, one schema step,
`@handijitcom/ui` 3, the shared date and recurrence packages, and the service engine's revised
`messaging` task part (E17, K-4). An archive build (with its archive peers) and this one were
run side by side: about 137,000 random calls of the pure functions and 100 random scenarios of
40–60 service calls on SQLite (ids canonicalized, names mapped) showed no difference; the
digest's e-mail was removed after that comparison (Ek A).

### Changed

- **Renamed** to `@handijitcom/domain-reminder`; `Hatirlatma*` names are `Reminder*`
  (`ReminderError`, `REMINDER_TEXTS`, `createReminderClient` …); tables `reminder_*`, module
  `reminder`, ids `Id<"reminder.item">` …; built-in rules `reminder.task` and
  `reminder.delayed`; stages `d<n>`, `overdue`, `threshold`; the e-mail channel `email`.
- **One schema step** (`REMINDER_SCHEMA_VERSION` 1): `REMINDER_SCHEMA_SQL` and
  `REMINDER_SCHEMA_STEPS`, the task type included.
- **Refusals carry the data contract's codes** with the refusal in `details.reason`:
  `INVALID`, `NOT_FOUND`, `WRONG_STATUS` (`taskClosed`), `BLOCKED` (`notOwn`), `CONFLICT`
  (`taskAlreadyOpen`). `reminderError`, `REFUSAL_CODES` and `refusalOf` are exported.
- **Repetitions** are `@handijitcom/recurrence` calendar rules; the package's own recurrence
  code is gone. Calendar arithmetic and time zones come from `@handijitcom/date`.
- **Phones leave as E.164**: an SMS or WhatsApp message's `to` and a delayed trigger's
  recipient phone go through `@handijitcom/tr`'s `normalizePhone`; another number fails the
  message (or the call) with its reason.
- `Task.kind` is `string | null` (no longer optional).
- ui 3: the "soon" badge is ink, the warning tokens ui 3 dropped are replaced.
- Peers: app-kit ^1.0.0, data ^2.1.0, date ^1.0.0, recurrence ^1.0.0, tr ^1.1.0; for `/react`
  ui ^3.20.0 and React 19.

### Removed

- The daily digest's e-mail (`digestRecipients`, `isEmail`, `Digest.subject` and `.text`,
  their texts and the settings field): the service engine's Ek A ("dönemsel e-posta raporu").
  The digest is a desktop notification only; `buildDigest` takes `{ texts }`.
- The `program-tools` contract step, the Electron smoke test, the schema migration from
  version 1 and the dead calendar helpers no entry shipped.

### Fixed

- **Cancel saved the form.** ui 3's `Button` is a submit button unless told otherwise, so
  Cancel in the own reminder form and in the new task form submitted what was typed. Both are
  `type="button"` now.
