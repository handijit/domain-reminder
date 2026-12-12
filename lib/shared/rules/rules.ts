import { parseRule } from "@handijitcom/recurrence";

import type {
  ReminderRuleDefinition,
  RuleSettings,
  RuleView,
} from "../../types/rule";
import type { Severity } from "../../types/reminder";

const RULE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const KINDS = new Set(["date", "threshold", "recurring"]);
const SEVERITIES = new Set<Severity>(["info", "warning", "critical"]);
const MAX_OFFSET = 3650;

/** Whether `offsets` is a list of whole days from 0 to 3650. */
const isOffsetList = (offsets: unknown): offsets is readonly number[] =>
  Array.isArray(offsets) &&
  offsets.every(
    (offset) =>
      Number.isInteger(offset) &&
      (offset as number) >= 0 &&
      (offset as number) <= MAX_OFFSET
  );

/** The offsets without repeats, from the largest; none means the due day itself (`[0]`). */
const sortOffsets = (offsets: readonly number[]): readonly number[] =>
  offsets.length === 0 ? [0] : [...new Set(offsets)].sort((a, b) => b - a);

const assertRule = (rule: ReminderRuleDefinition): void => {
  const fail = (message: string): never => {
    throw new RangeError(`defineReminderRules: rule ${rule.id}: ${message}`);
  };
  if (typeof rule.id !== "string" || !RULE_ID.test(rule.id)) {
    throw new RangeError(
      `defineReminderRules: a rule id must be lower-case letters, digits, ".", "-" and "_" (at most 64), received ${JSON.stringify(rule.id)}`
    );
  }
  if (typeof rule.title !== "string" || rule.title.trim() === "") {
    fail("needs a title");
  }
  if (!KINDS.has(rule.kind)) {
    fail(
      `kind must be date, threshold or recurring, received ${String(rule.kind)}`
    );
  }
  if (rule.kind === "recurring") {
    if (rule.recurrence === undefined) {
      fail("a recurring rule needs recurrence");
    }
    let parsed: ReturnType<typeof parseRule> | undefined;
    try {
      parsed = parseRule(rule.recurrence);
    } catch (error) {
      fail(`recurrence: ${(error as Error).message}`);
    }
    if (!("frequency" in (parsed as object))) {
      fail("recurrence must be a calendar rule (@handijitcom/recurrence)");
    }
  } else if (typeof rule.source !== "string" || rule.source === "") {
    fail("a date or threshold rule needs a source");
  }
  if (rule.offsets !== undefined && !isOffsetList(rule.offsets)) {
    fail("offsets must be whole days from 0 to 3650");
  }
  if (rule.severity !== undefined && !SEVERITIES.has(rule.severity)) {
    fail(
      `severity must be info, warning or critical, received ${String(rule.severity)}`
    );
  }
  if (rule.compose !== undefined && typeof rule.compose !== "function") {
    fail("compose must be a function");
  }
};

/**
 * Checks a program's rules and returns them frozen. Throws `RangeError` for a malformed rule
 * (an id that is not a plain key, a missing title, a date or threshold rule without a source,
 * a recurring one without a valid recurrence, offsets outside 0–3650) and for two rules with
 * one id.
 */
const defineReminderRules = (
  rules: readonly ReminderRuleDefinition[]
): readonly ReminderRuleDefinition[] => {
  const seen = new Set<string>();
  for (const rule of rules) {
    assertRule(rule);
    if (seen.has(rule.id)) {
      throw new RangeError(
        `defineReminderRules: two rules have the id ${rule.id}`
      );
    }
    seen.add(rule.id);
  }
  return Object.freeze([...rules]);
};

/** A rule as it is in effect: its definition with the user's settings applied. */
const ruleView = (
  rule: ReminderRuleDefinition,
  settings?: RuleSettings
): RuleView => {
  const canSend = rule.compose !== undefined;
  return {
    id: rule.id,
    title: rule.title,
    description: rule.description ?? "",
    group: rule.group ?? "",
    kind: rule.kind,
    enabled: settings?.enabled ?? rule.enabled ?? true,
    offsets:
      rule.kind === "threshold"
        ? []
        : sortOffsets(settings?.offsets ?? rule.offsets ?? [0]),
    overdue: rule.overdue ?? true,
    desktop: settings?.desktop ?? rule.desktop ?? true,
    canSend,
    outbound:
      canSend && (settings?.outbound ?? rule.outboundByDefault ?? false),
    severity: rule.severity ?? "info",
    recurrence: rule.recurrence ?? null,
  };
};

export { defineReminderRules, isOffsetList, ruleView, sortOffsets };
