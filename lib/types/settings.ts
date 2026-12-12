/** The user's reminder settings, the same for every rule. */
type ReminderSettings = {
  /** Whether desktop notifications are shown at all. Default true. */
  desktop: boolean;
  /**
   * The time of day (`HH:MM`, the company's time zone) a date reminder's new stage comes into
   * the inbox and notifies. Default `09:00`.
   */
  notifyTime: string;
  /**
   * More new reminders than this at once make one summary notification instead of one each.
   * Default 3.
   */
  groupAbove: number;
  /** Whether the daily digest is made. Default true. */
  digest: boolean;
  /**
   * When the daily digest comes (`HH:MM`, the company's time zone), or at the first run after
   * it. Default `08:30`.
   */
  digestTime: string;
  /** Days a done or resolved reminder is kept (1–3650). Default 90. */
  keepClosedDays: number;
};

export type { ReminderSettings };
