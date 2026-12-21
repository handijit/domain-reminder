import { fillText } from "@handijitcom/app-kit";
import { isServiceError } from "@handijitcom/data";
import type {
  FollowupOutcome,
  FollowupResult,
} from "@handijitcom/domain-reminder";
import {
  ChipGroup,
  DateField,
  Field,
  FormDialog,
  FormGrid,
  FormGridItem,
  Textarea,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { attempt } from "./attempt";
import { errorText, useReminderTexts } from "./texts-context";

type FollowupResultDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  /** Whom the call was made to, for the title. */
  name: string;
  /** Writes the result (the engine's operation over the service's `result`). */
  onSave: (result: FollowupResult) => Promise<unknown>;
  /** The results offered. Default all four. */
  outcomes?: readonly FollowupOutcome[];
  testId?: string;
};

const OUTCOMES: readonly FollowupOutcome[] = [
  "reached",
  "unreachable",
  "booked",
  "declined",
];

/**
 * What came of a follow-up call: the result, the day to call again when there is one, and a note.
 * A refused day is said under its field, anything else above the buttons; what was typed stays.
 * Mount it per follow-up (its `key`), so each opens empty.
 */
const FollowupResultDialog = ({
  isOpen,
  onClose,
  name,
  onSave,
  outcomes = OUTCOMES,
  testId,
}: FollowupResultDialogProps): ReactElement => {
  const texts = useReminderTexts();
  const [outcome, setOutcome] = useState<FollowupOutcome | null>(null);
  const [nextOn, setNextOn] = useState("");
  const [note, setNote] = useState("");
  const [outcomeError, setOutcomeError] = useState<string | undefined>();
  const [dayError, setDayError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  // The results after which the customer may be called again.
  const again =
    outcome === "reached" || outcome === "unreachable" ? outcome : null;

  const save = async (): Promise<void> => {
    setDayError(undefined);
    setFailure(null);
    if (outcome === null) {
      setOutcomeError(texts.followupResultRequired);
      return;
    }
    setSaving(true);
    try {
      await attempt(() =>
        onSave({
          outcome,
          note: note.trim(),
          nextOn: again !== null && nextOn !== "" ? nextOn : null,
        })
      );
      onClose();
    } catch (error) {
      const issue = isServiceError(error)
        ? error.fields.find((field) => field.field === "nextOn")
        : undefined;
      if (issue === undefined) setFailure(errorText(error, texts));
      else setDayError(issue.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={fillText(texts.followupResultTitle, { name })}
      submitLabel={texts.followupSave}
      cancelLabel={texts.cancel}
      onSubmit={save}
      isSubmitting={isSaving}
      isDirty={outcome !== null || note !== ""}
      error={failure}
      testId={testId}
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label={texts.followupResult} error={outcomeError} isRequired>
            {(props) => (
              <ChipGroup<FollowupOutcome>
                {...props}
                label={texts.followupResult}
                options={outcomes.map((value) => ({
                  value,
                  label: texts.followupOutcomes[value],
                }))}
                value={outcome}
                onChange={(value) => {
                  setOutcome(value);
                  setOutcomeError(undefined);
                }}
              />
            )}
          </Field>
        </FormGridItem>
        {again !== null && (
          <FormGridItem span={12}>
            <Field
              label={texts.followupNextDay}
              hint={texts.followupNextDayHints[again]}
              error={dayError}
            >
              {(props) => (
                <DateField
                  {...props}
                  value={nextOn}
                  onChange={(event) => {
                    setNextOn(event.target.value);
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <Field label={texts.followupNote}>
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
        </FormGridItem>
      </FormGrid>
    </FormDialog>
  );
};

export type { FollowupResultDialogProps };
export { FollowupResultDialog };
