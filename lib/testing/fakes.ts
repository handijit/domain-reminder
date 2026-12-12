import type {
  OutboundMessage,
  OutboundResult,
  ReminderNotification,
  ReminderNotifier,
  ReminderSender,
} from "@handijitcom/domain-reminder";

/** A notifier that records what it was asked to show. */
type FakeNotifier = ReminderNotifier & {
  readonly shown: ReminderNotification[];
  /** Makes the next calls throw (a notification system that is off). */
  fail: (error: Error | null) => void;
};

/** A sender that records the messages and answers as told. */
type FakeSender = ReminderSender & {
  readonly sent: OutboundMessage[];
  /** What the next sends answer (default `{ status: "queued" }`), or an error to throw. */
  answer: (result: OutboundResult | Error) => void;
};

/** A notifier for tests: `shown` holds every notification in order. */
const createFakeNotifier = (): FakeNotifier => {
  const shown: ReminderNotification[] = [];
  let failure: Error | null = null;
  return {
    shown,
    fail: (error) => {
      failure = error;
    },
    notify: (notification) => {
      if (failure !== null) throw failure;
      shown.push(structuredClone(notification));
    },
  };
};

/**
 * A sender for tests, standing in for the program's message add-on: like a queue, it records a
 * message once per idempotency key and answers the same for a repeat.
 */
const createFakeSender = (): FakeSender => {
  const sent: OutboundMessage[] = [];
  let next: OutboundResult | Error = { status: "queued" };
  return {
    sent,
    answer: (result) => {
      next = result;
    },
    send: (message) => {
      if (next instanceof Error) throw next;
      if (
        !sent.some((item) => item.idempotencyKey === message.idempotencyKey)
      ) {
        sent.push(structuredClone(message));
      }
      return next;
    },
  };
};

/** A clock a test moves by hand, answering ISO 8601 UTC instants like the service's. */
type FakeClock = {
  now: () => string;
  /** The same instant in milliseconds (a data context's clock). */
  ms: () => number;
  set: (time: number | string) => void;
  advance: (ms: number) => void;
};

const millisecondsOf = (time: number | string, caller: string): number => {
  const value = typeof time === "number" ? time : Date.parse(time);
  if (!Number.isFinite(value)) {
    throw new RangeError(`${caller}: invalid time ${String(time)}`);
  }
  return value;
};

/** A clock starting at `start` (epoch ms, or a date text `Date.parse` reads). */
const createFakeClock = (start: number | string): FakeClock => {
  let time = millisecondsOf(start, "createFakeClock");
  return {
    now: () => new Date(time).toISOString(),
    ms: () => time,
    set: (value) => {
      time = millisecondsOf(value, "FakeClock.set");
    },
    advance: (ms) => {
      time += ms;
    },
  };
};

export type { FakeClock, FakeNotifier, FakeSender };
export { createFakeClock, createFakeNotifier, createFakeSender };
