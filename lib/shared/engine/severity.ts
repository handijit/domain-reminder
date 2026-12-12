import type { Severity } from "../../types/reminder";

const RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

/** The graver of two severities. */
const graver = (a: Severity, b: Severity): Severity =>
  RANK[a] >= RANK[b] ? a : b;

/** A severity's rank: 0 info, 1 warning, 2 critical (for sorting). */
const severityRank = (severity: Severity): number => RANK[severity];

export { graver, severityRank };
