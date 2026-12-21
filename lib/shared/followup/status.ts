import type { FollowupStatus } from "../../types/followup";

/** The follow-ups still to be worked on. */
const FOLLOWUP_LIVE_STATUSES: readonly FollowupStatus[] = Object.freeze([
  "open",
  "contacted",
  "retry",
]);

/** The colour role of each status, for a list's badge (`@handijitcom/ui`'s `StatusTone`). */
const FOLLOWUP_STATUS_TONES = Object.freeze({
  open: "warning",
  contacted: "info",
  retry: "warning",
  booked: "success",
  dismissed: "neutral",
  closed: "neutral",
} as const satisfies Record<FollowupStatus, string>);

export { FOLLOWUP_LIVE_STATUSES, FOLLOWUP_STATUS_TONES };
