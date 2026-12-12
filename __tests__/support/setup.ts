import { vi } from "vitest";

import type {
  ReminderCandidate,
  ReminderId,
  ReminderRuleDefinition,
  ReminderServiceOptions,
} from "../../lib/index";
import { createReminderService } from "../../lib/index";
import {
  createFakeClock,
  createFakeNotifier,
  createFakeSender,
  createMemoryReminderStore,
} from "../../lib/testing";

/** 10:00 in Istanbul on Thursday 12 November 2026. */
const START = "2026-11-12T07:00:00.000Z";

const id = (n: number): string =>
  `0193a3c4-7e21-7a3b-9c4d-${String(n).padStart(12, "0")}`;

/** The program's default rules of a test: one of each kind. */
const defaultRules = (): ReminderRuleDefinition[] => [
  {
    id: "stock.expiry",
    title: "Son kullanma tarihi",
    group: "Stok",
    kind: "date",
    source: "expiry",
    offsets: [30, 7, 0],
  },
  {
    id: "stock.critical",
    title: "Kritik stok",
    kind: "threshold",
    source: "critical",
    severity: "warning",
  },
];

type SetupOptions = Partial<Omit<ReminderServiceOptions, "store">> & {
  /** The candidates the sources answer, by source id (mutable). */
  candidates?: Record<string, ReminderCandidate[]>;
  start?: string;
};

/** A service over the in-memory store, a hand-moved clock, a recording notifier and sender. */
const setup = ({
  candidates = {},
  start = START,
  ...options
}: SetupOptions = {}) => {
  const clock = createFakeClock(start);
  const store = createMemoryReminderStore({ now: clock.ms });
  const notifier = createFakeNotifier();
  const sender = createFakeSender();
  const logger = { warn: vi.fn() };
  const found: Record<string, ReminderCandidate[]> = {
    expiry: [],
    critical: [],
    ...candidates,
  };
  const service = createReminderService({
    store,
    rules: defaultRules(),
    sources: {
      expiry: () => found.expiry ?? [],
      critical: () => found.critical ?? [],
    },
    notifier,
    sender,
    now: clock.now,
    logger,
    ...options,
  });
  /** The inbox row of a rule's key. */
  const idOf = (key: string, ruleId = ""): ReminderId => {
    const row = store
      .rows()
      .find((item) => item.key === key && item.ruleId === ruleId);
    if (row === undefined) throw new Error(`no row ${ruleId}:${key}`);
    return row.id;
  };
  return { service, store, clock, notifier, sender, logger, found, idOf };
};

export { defaultRules, id, setup, START };
