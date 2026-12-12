import { createTextsContext } from "@handijitcom/app-kit/react";
import type { TextsProviderProps } from "@handijitcom/app-kit/react";
import { isServiceError } from "@handijitcom/data";
import type { ReminderTexts } from "@handijitcom/domain-reminder";
import { REMINDER_TEXTS } from "@handijitcom/domain-reminder";

// The one text pattern of every package (app-kit's `createTextsContext`): a provider lays a
// program's words over the provider above it, and the panels read them with
// `useReminderTexts`.
const { TextsProvider, useTexts } = createTextsContext(REMINDER_TEXTS, {
  name: "ReminderTexts",
});

/** Props of `ReminderTextsProvider`: the words to replace (`texts`) and the panels below it. */
type ReminderTextsProviderProps = TextsProviderProps<ReminderTexts>;

/** Gives every panel below it the program's texts, over those of a provider above. */
const ReminderTextsProvider = TextsProvider;

/** The texts of the nearest `ReminderTextsProvider`, or the defaults. */
const useReminderTexts = (): ReminderTexts => useTexts();

/**
 * A refusal's sentence (a `ReminderError`, or data's `DataError` such as a stale version),
 * else the general one: an unexpected error's text is never shown.
 */
const errorText = (error: unknown, texts: ReminderTexts): string =>
  isServiceError(error) ? error.message : texts.actionFailed;

export type { ReminderTextsProviderProps };
export { errorText, ReminderTextsProvider, useReminderTexts };
