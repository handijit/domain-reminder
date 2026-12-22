import { DEFAULT_TIME_ZONE, todayIso } from "@handijitcom/app-kit";
import { WriteButton } from "@handijitcom/app-kit/react";
import { isCalendarDate, nowUtc, toInstant } from "@handijitcom/data";
import type {
  OwnReminderInput,
  OwnRepeat,
  ReminderTarget,
} from "@handijitcom/domain-reminder";
import { isTimeOfDay, zonedTimeToInstant } from "@handijitcom/date";
import {
  Button,
  DateField,
  Field,
  Input,
  Select,
  Textarea,
  UIVariant,
} from "@handijitcom/ui";
import type { FormEvent, ReactElement } from "react";
import { useState } from "react";

import { attempt } from "./attempt";
import { errorText, useReminderTexts } from "./texts-context";

type RepeatChoice = "none" | OwnRepeat["frequency"];

type ReminderFormProps = {
  /** Saves the reminder (the service's `add`, or an IPC call to it). */
  onSubmit: (input: OwnReminderInput) => Promise<unknown>;
  onCancel?: () => void;
  /** The record the reminder is about (opened from its screen). */
  target?: ReminderTarget;
  /** A title to start with ("Ara: Ayşe Yılmaz"). */
  initialTitle?: string;
  /** The time a new reminder starts with (`HH:MM`). Default `09:00`. */
  defaultTime?: string;
  /**
   * The company's time zone: the day and time typed are its wall clock. Default
   * `Europe/Istanbul`.
   */
  timeZone?: string;
  /** The clock, as ISO 8601 UTC instants. Default `@handijitcom/data`'s `nowUtc`. */
  now?: () => string;
};

/**
 * The form of the user's own reminder: title, day, time, an optional repetition (daily,
 * weekly, monthly, yearly) and a note. A missing title or day is said under its field; a
 * refused save says why and keeps what was typed.
 */
const ReminderForm = ({
  onSubmit,
  onCancel,
  target,
  initialTitle = "",
  defaultTime = "09:00",
  timeZone = DEFAULT_TIME_ZONE,
  now: clock = nowUtc,
}: ReminderFormProps): ReactElement => {
  const texts = useReminderTexts();
  const [title, setTitle] = useState(initialTitle);
  const [day, setDay] = useState(() => todayIso(clock(), timeZone));
  const [time, setTime] = useState(defaultTime);
  const [repeat, setRepeat] = useState<RepeatChoice>("none");
  const [note, setNote] = useState("");
  const [titleError, setTitleError] = useState<string | undefined>();
  const [dueError, setDueError] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const hasTitle = title.trim() !== "";
    const hasDue = isCalendarDate(day) && isTimeOfDay(time);
    setTitleError(hasTitle ? undefined : texts.errors.titleRequired);
    setDueError(hasDue ? undefined : texts.errors.dueRequired);
    if (!hasTitle || !hasDue) return;
    setSaving(true);
    setSaveError(null);
    attempt(() =>
      onSubmit({
        title: title.trim(),
        note: note.trim(),
        dueAt: toInstant(zonedTimeToInstant(day, time, { timeZone })),
        repeat: repeat === "none" ? null : { frequency: repeat },
        ...(target === undefined ? {} : { target }),
      })
    )
      .catch((error: unknown) => {
        setSaveError(errorText(error, texts));
      })
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <form className="hd-reminder-form" onSubmit={submit} noValidate>
      <Field label={texts.formTitle} error={titleError} isRequired>
        {(props) => (
          <Input
            {...props}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
          />
        )}
      </Field>
      <div className="hd-reminder-form__when">
        <Field label={texts.formDay} error={dueError} isRequired>
          {(props) => (
            <DateField
              {...props}
              value={day}
              onChange={(event) => {
                setDay(event.target.value);
              }}
            />
          )}
        </Field>
        <Field label={texts.formTime}>
          {(props) => (
            <DateField
              {...props}
              type="time"
              value={time}
              onChange={(event) => {
                setTime(event.target.value);
              }}
            />
          )}
        </Field>
        <Field label={texts.formRepeat}>
          {(props) => (
            <Select<RepeatChoice>
              {...props}
              label={texts.formRepeat}
              value={repeat}
              onChange={setRepeat}
              options={[
                { value: "none", label: texts.repeatNone },
                { value: "daily", label: texts.repeatDay },
                { value: "weekly", label: texts.repeatWeek },
                { value: "monthly", label: texts.repeatMonth },
                { value: "yearly", label: texts.repeatYear },
              ]}
            />
          )}
        </Field>
      </div>
      <Field label={texts.formNote}>
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        )}
      </Field>
      {saveError !== null && (
        <div className="hd-reminder-form__error" role="alert">
          {saveError}
        </div>
      )}
      <div className="hd-reminder-form__actions">
        {onCancel !== undefined && (
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={onCancel}
          >
            {texts.cancel}
          </Button>
        )}
        <WriteButton
          type="submit"
          variant={UIVariant.PRIMARY}
          isLoading={isSaving}
        >
          {texts.save}
        </WriteButton>
      </div>
    </form>
  );
};

export type { ReminderFormProps };
export { ReminderForm };
