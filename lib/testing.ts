// The testing entry: an in-memory store with the SQLite store's semantics, a recording
// notifier and a hand-moved clock, for a program's tests of its own rules. The package calls
// no outside service, so there is no fake server here.
export { createFakeClock, createFakeNotifier } from "./testing/fakes";
export type { FakeClock, FakeNotifier } from "./testing/fakes";
export { createMemoryReminderStore } from "./testing/memory-reminder-store";
export type {
  MemoryReminderStore,
  MemoryReminderStoreOptions,
} from "./testing/memory-reminder-store";
