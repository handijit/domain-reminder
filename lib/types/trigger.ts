import type { ReminderId } from "./ids";
import type { OutboundRecipient, OutboundResult } from "./outbound";
import type { ReminderTarget } from "./reminder";

/**
 * A delayed trigger the engine schedules: something that has to reach the engine again after a
 * waiting time unless it is cancelled first (an approval request still unanswered after 24 hours,
 * K-4; a delivery's satisfaction call three days later). It is an inbox row of this computer
 * (`DELAYED_RULE_ID`, never synced): the computer that scheduled it fires it, also after a
 * restart.
 */
type DelayedTriggerInput = {
  /**
   * What kind of trigger it is (`approval.unanswered`, `feedback.call`): lower-case letters,
   * digits, `.`, `-` and `_`, at most 64.
   */
  topic: string;
  /**
   * Unique within the topic and stable (the request's id): scheduling a key again replaces its
   * trigger and starts the wait over. At most 200 characters.
   */
  key: string;
  /** The waiting time in whole minutes, 0–43200 (30 days); 0 fires on the next run. */
  delayMinutes: number;
  /** The line the inbox's planned list shows while it waits. */
  title: string;
  detail?: string;
  /** The record it is about (`customerapproval.request` and its UUIDv7). */
  target?: ReminderTarget | null;
  /** Who the engine's message goes to, kept for the gate; a phone is kept as E.164. */
  recipient?: OutboundRecipient;
  /** Values the engine needs when it fires (a template's), kept for the gate. */
  vars?: Readonly<Record<string, string | number>>;
};

/** A delayed trigger whose wait is over, as the gate is given it. */
type DelayedTrigger = {
  /** Its inbox row. */
  reminderId: ReminderId;
  topic: string;
  key: string;
  title: string;
  detail: string;
  target: ReminderTarget | null;
  recipient: OutboundRecipient | null;
  vars: Readonly<Record<string, string | number>>;
  /** When it was scheduled (ISO 8601 UTC). */
  scheduledAt: string;
  /** When its wait ended (ISO 8601 UTC); a computer that was off fires it later than this. */
  fireAt: string;
  /** One per scheduling: a queue that sees it twice acts once. */
  idempotencyKey: string;
};

/**
 * The gate (port) a delayed trigger reaches the engine through: the engine binds it (open a
 * task, hand a message to the message add-on). Its answer is kept on the inbox row like an
 * outbound message's (`outboundStatus`, `outboundError`); a gate that throws marks the row
 * `failed` with the reason. The package depends on no engine package.
 */
type ReminderTriggerGate = {
  fire: (trigger: DelayedTrigger) => OutboundResult | Promise<OutboundResult>;
};

export type { DelayedTrigger, DelayedTriggerInput, ReminderTriggerGate };
