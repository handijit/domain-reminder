/**
 * The channels of an outbound message: those the message add-on offers (SMS, WhatsApp template
 * messages, e-mail; ORTAK §13).
 */
type OutboundChannel = "sms" | "whatsapp" | "email";

/** Who a message goes to in İYS's terms (its API's values): a consumer or a merchant. */
type OutboundRecipientType = "BIREYSEL" | "TACIR";

/**
 * Who a reminder's message may go to, as a rule's source found it (kept with the reminder for
 * the rule's `compose`). Whether the person agreed to commercial messages is not here: the
 * message add-on keeps consent and decides.
 */
type OutboundRecipient = {
  name?: string;
  /** E.164 (`+905321234567`). */
  phone?: string;
  email?: string;
  recipientType?: OutboundRecipientType;
  /** The person's record as a polymorphic reference (`party.contact`), for its message log. */
  partyType?: string;
  partyId?: string;
};

/** A WhatsApp template message: an approved template's name, language and parameters. */
type OutboundTemplate = {
  name: string;
  language: string;
  /** Positional (`{{1}}` …) or named parameters of the body. */
  body?: readonly string[] | Readonly<Record<string, string>>;
  /** The value of a text header's one parameter. */
  headerText?: string;
};

/**
 * A rule's message for one reminder, before the service adds its key: a structural subset of
 * the message add-on's submit input, so an adapter hands it over as it is.
 */
type OutboundDraft = {
  channel: OutboundChannel;
  /** A phone number or an e-mail address. */
  to: string;
  /** Default `BIREYSEL`. */
  recipientType?: OutboundRecipientType;
  /**
   * The person's record (`party.contact` and its UUIDv7 id), for the person's message log.
   * The type is `<short name>.<entity>`, at most 64 characters. Both or neither; blank (`""`,
   * `null`) counts as absent.
   */
  partyType?: string;
  partyId?: string;
  /** The e-mail subject. */
  subject?: string;
  /** The text (the SMS, the e-mail body, the text kept for a WhatsApp template). */
  text: string;
  /** The WhatsApp template, required on that channel. */
  template?: OutboundTemplate;
  /**
   * A commercial message (a campaign) rather than an informational one (a due date): the
   * message add-on sends it only with the recipient's consent.
   */
  commercial?: boolean;
  /**
   * After this instant (ISO 8601 UTC) the message is pointless (yesterday's appointment): it is
   * not handed over, and a queue that holds it drops it. Default for a date reminder that is not
   * overdue: the end of its due day in the company's time zone.
   */
  validUntil?: string;
  /**
   * The record the message is about, as a polymorphic reference (ORTAK §2): its type
   * (`workorder.work_order`, at most 64 characters) with `sourceId`. Both or neither; blank
   * (`""`, `null`) counts as absent, and when a draft names neither, the service sends the
   * reminder's target.
   */
  sourceType?: string;
  /** That record's UUIDv7 id. */
  sourceId?: string;
};

/** The message handed to the sender. */
type OutboundMessage = OutboundDraft & {
  /** One per reminder, stage and due day: a queue that sees it twice sends once. */
  idempotencyKey: string;
};

/** What the sender did with a message. */
type OutboundResult = {
  /** `queued`: in the add-on's message queue; `sent`: delivered to the provider. */
  status: "queued" | "sent" | "skipped";
  /** Why it was skipped (the add-on is off, no provider for the channel), in the user's words. */
  reason?: string;
};

/**
 * The message add-on's registration point (ORTAK §13): an adapter the program binds only when
 * the licence has the add-on, typically over `domain-communication`'s outbox. The package sends
 * nothing itself and depends on no message package; without a sender it works on the inbox and
 * desktop notifications alone.
 */
type ReminderSender = {
  send: (message: OutboundMessage) => OutboundResult | Promise<OutboundResult>;
};

export type {
  OutboundChannel,
  OutboundDraft,
  OutboundMessage,
  OutboundRecipient,
  OutboundRecipientType,
  OutboundResult,
  OutboundTemplate,
  ReminderSender,
};
