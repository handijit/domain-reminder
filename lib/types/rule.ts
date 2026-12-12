import type { CalendarRule } from "@handijitcom/recurrence";

import type { OutboundDraft, OutboundRecipient } from "./outbound";
import type { Reminder, ReminderTarget, Severity } from "./reminder";

/**
 * One thing a rule's source found: a lot that expires, an account whose payment is due, a
 * product under its critical level.
 */
type ReminderCandidate = {
  /** Unique within the rule and stable across runs (`lot:42`). */
  key: string;
  title: string;
  detail?: string;
  /** The day it is due (`YYYY-MM-DD`); required for a date rule, ignored otherwise. */
  dueDay?: string;
  /** The record it is about (`party.account` and its id), for the program's "open" action. */
  target?: ReminderTarget;
  /** Who an outbound message goes to. */
  recipient?: OutboundRecipient;
  /** Values for the message template. */
  vars?: Readonly<Record<string, string | number>>;
  /** A severity of its own, raised further when due soon or overdue. Default: the rule's. */
  severity?: Severity;
};

/** What a source is asked. */
type SourceContext = {
  /** Today in the company's time zone (`YYYY-MM-DD`). */
  today: string;
  /** The instant of the evaluation (ISO 8601 UTC). */
  now: string;
  /**
   * For a date rule, the last due day that is in a reminder window today (today plus the
   * rule's largest offset): return every candidate due on or before it, overdue ones too.
   */
  until: string;
  /** The rule, as the user set it. */
  rule: RuleView;
};

/**
 * A query of the program that finds a rule's candidates. It returns the whole current set:
 * a reminder whose candidate is missing from a successful answer is resolved. A source that
 * throws changes nothing for its rule.
 */
type ReminderSource = (
  context: SourceContext
) => readonly ReminderCandidate[] | Promise<readonly ReminderCandidate[]>;

/** What a rule's `compose` is given. */
type ComposeContext = {
  reminder: Reminder;
  /** Days from today to the due day (negative: overdue); null when there is no due day. */
  daysLeft: number | null;
  rule: RuleView;
};

/**
 * A rule the program defines (the engine or its sector pack); the user may switch it off and
 * change its days and channels.
 * - `date`: candidates with a due day; reminders `offsets` days before it, on it (`0`) and,
 *   with `overdue`, after it. Each offset reached is a new stage that notifies again.
 * - `threshold`: candidates are what is over or under a limit right now (critical stock, an
 *   unanswered order); a reminder lives while its candidate is there.
 * - `recurring`: no source; one reminder per occurrence of `recurrence`, `offsets` days ahead.
 *   A newer occurrence replaces an older one that was never done.
 */
type ReminderRuleDefinition = {
  /** Stable and unique (`stock.expiry`): lower-case letters, digits, `.`, `-`, `_`; at most 64. */
  id: string;
  title: string;
  description?: string;
  /** A heading the settings list groups rules under (`Stok`). */
  group?: string;
  kind: "date" | "threshold" | "recurring";
  /** The id of its source among the service's `sources`; required unless `recurring`. */
  source?: string;
  /** Days before the due day, for `date` and `recurring` (0–3650). Default (and empty): `[0]`. */
  offsets?: readonly number[];
  /** Keep reminding after the due day. Default true. */
  overdue?: boolean;
  /** A calendar rule of `@handijitcom/recurrence`, required for `recurring`. */
  recurrence?: CalendarRule;
  /** Default `info`. */
  severity?: Severity;
  /** Default true. */
  enabled?: boolean;
  /** Show desktop notifications. Default true. */
  desktop?: boolean;
  /**
   * Builds the outbound message of a reminder (null: none for this one). Without it the rule
   * sends nothing; with it, sending stays off until the user turns it on unless
   * `outboundByDefault`.
   */
  compose?: (context: ComposeContext) => OutboundDraft | null;
  /** Default false. */
  outboundByDefault?: boolean;
};

/** What the user changed of a rule; null keeps the definition's value. */
type RuleSettings = {
  ruleId: string;
  enabled: boolean | null;
  offsets: readonly number[] | null;
  desktop: boolean | null;
  outbound: boolean | null;
};

/** A rule as it is in effect: the definition with the user's settings applied. */
type RuleView = {
  id: string;
  title: string;
  description: string;
  group: string;
  kind: ReminderRuleDefinition["kind"];
  enabled: boolean;
  /** Sorted from the largest; empty for a threshold rule. */
  offsets: readonly number[];
  overdue: boolean;
  desktop: boolean;
  /** Whether the rule can send at all (it has `compose`). */
  canSend: boolean;
  outbound: boolean;
  severity: Severity;
  recurrence: CalendarRule | null;
};

/** A change to a rule's settings; `null` returns a field to the definition's value. */
type RuleSettingsPatch = Partial<Omit<RuleSettings, "ruleId">>;

export type {
  ComposeContext,
  ReminderCandidate,
  ReminderRuleDefinition,
  ReminderSource,
  RuleSettings,
  RuleSettingsPatch,
  RuleView,
  SourceContext,
};
