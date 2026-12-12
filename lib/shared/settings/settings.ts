import { isTimeOfDay } from "@handijitcom/date";

import type { ReminderSettings } from "../../types/settings";

/** The settings a new program starts with. */
const DEFAULT_SETTINGS: ReminderSettings = Object.freeze({
  desktop: true,
  notifyTime: "09:00",
  groupAbove: 3,
  digest: true,
  digestTime: "08:30",
  keepClosedDays: 90,
});

const isWhole = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) &&
  (value as number) >= min &&
  (value as number) <= max;

type Check = (value: unknown) => boolean;

const CHECKS: Record<keyof ReminderSettings, Check> = {
  desktop: (value) => typeof value === "boolean",
  notifyTime: isTimeOfDay,
  groupAbove: (value) => isWhole(value, 1, 50),
  digest: (value) => typeof value === "boolean",
  digestTime: isTimeOfDay,
  keepClosedDays: (value) => isWhole(value, 1, 3650),
};

const parseStored = (stored: string | null): unknown => {
  if (stored === null) return null;
  try {
    return JSON.parse(stored) as unknown;
  } catch {
    return null;
  }
};

/**
 * Settings read back from storage: every valid field kept, everything else (a field a newer
 * version wrote, a damaged value, unreadable JSON) falls back to the default.
 */
const readSettings = (stored: string | null): ReminderSettings => {
  const parsed = parseStored(stored);
  const source =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [key, check] of Object.entries(CHECKS)) {
    if (check(source[key])) result[key] = source[key];
  }
  return result as ReminderSettings;
};

/**
 * Throws `RangeError` naming the field when a settings change holds an invalid value (a time
 * that is not `HH:MM`, a number out of range) or a field that
 * does not exist.
 */
const assertSettingsPatch = (patch: Partial<ReminderSettings>): void => {
  for (const [key, value] of Object.entries(patch)) {
    const check = CHECKS[key as keyof ReminderSettings] as Check | undefined;
    if (check === undefined) {
      throw new RangeError(`setSettings: unknown setting ${key}`);
    }
    if (!check(value)) {
      throw new RangeError(
        `setSettings: invalid ${key}: ${JSON.stringify(value)}`
      );
    }
  }
};

export { assertSettingsPatch, DEFAULT_SETTINGS, readSettings };
