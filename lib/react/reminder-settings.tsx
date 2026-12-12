import {
  SettingsBlock,
  SettingsGroup,
  SettingsRow,
} from "@handijitcom/app-kit/react";
import type {
  ReminderTexts,
  ReminderSettings,
  RuleSettingsPatch,
  RuleView,
} from "@handijitcom/domain-reminder";
import { isOffsetList } from "@handijitcom/domain-reminder";
import { isTimeOfDay } from "@handijitcom/date";
import { DateField, Input, Switch } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { attempt } from "./attempt";
import { errorText, useReminderTexts } from "./texts-context";

/** Runs a settings change and reports a refusal in the user's words. */
const useSave = (
  texts: ReminderTexts
): {
  error: string | null;
  save: (work: () => Promise<unknown>) => void;
} => {
  const [error, setError] = useState<string | null>(null);
  return {
    error,
    save: (work) => {
      setError(null);
      attempt(work).catch((cause: unknown) => {
        setError(errorText(cause, texts));
      });
    },
  };
};

type TextSettingProps = {
  label: string;
  hint?: string;
  value: string;
  /** Answers the error to show, or null when the value is valid and was committed. */
  commit: (text: string) => string | null;
  inputType?: "text" | "time";
};

/** A text setting committed on blur or Enter, with its validation error under it. */
const TextSetting = ({
  label,
  hint,
  value,
  commit,
  inputType = "text",
}: TextSettingProps): ReactElement => {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const done = (): void => {
    if (text === value) {
      setError(null);
      return;
    }
    setError(commit(text));
  };
  const common = {
    "aria-label": label,
    "aria-invalid": error !== null || undefined,
    value: text,
    onChange: (event: { target: { value: string } }) => {
      setText(event.target.value);
    },
    onBlur: done,
    onKeyDown: (event: { key: string }) => {
      if (event.key === "Enter") done();
    },
  };
  return (
    <SettingsRow label={label} {...(hint === undefined ? {} : { hint })}>
      <div className="hd-reminder-settings__field">
        {inputType === "time" ? (
          <DateField type="time" size="sm" {...common} />
        ) : (
          <Input size="sm" {...common} />
        )}
        {error !== null && (
          <div className="hd-reminder-settings__error" role="alert">
            {error}
          </div>
        )}
      </div>
    </SettingsRow>
  );
};

const parseOffsets = (text: string): number[] | null => {
  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const numbers = parts.map((part) =>
    /^\d+$/.test(part) ? Number(part) : NaN
  );
  return numbers.length > 0 && isOffsetList(numbers) ? numbers : null;
};

const kindHint = (rule: RuleView, texts: ReminderTexts): string =>
  rule.description !== ""
    ? rule.description
    : rule.kind === "threshold"
      ? texts.ruleThreshold
      : rule.kind === "recurring"
        ? texts.ruleRecurring
        : rule.overdue
          ? texts.ruleOverdue
          : "";

type ReminderRuleSettingsProps = {
  /** The rules as the service's `rules()` answers them. */
  rules: readonly RuleView[];
  /** Saves a change (the service's `setRule`, or an IPC call to it). */
  onChange: (ruleId: string, patch: RuleSettingsPatch) => Promise<unknown>;
};

/**
 * The rules, grouped as the program groups them: each can be switched off, and an enabled one
 * shows its days (date and recurring rules), its desktop notification and, when the rule can
 * send, its outbound message.
 */
const ReminderRuleSettings = ({
  rules,
  onChange,
}: ReminderRuleSettingsProps): ReactElement => {
  const texts = useReminderTexts();
  const { error, save } = useSave(texts);
  const groups = new Map<string, RuleView[]>();
  for (const rule of rules) {
    const title = rule.group === "" ? texts.rulesTitle : rule.group;
    groups.set(title, [...(groups.get(title) ?? []), rule]);
  }
  return (
    <div className="hd-reminder-settings">
      {error !== null && (
        <div className="hd-reminder-settings__error" role="alert">
          {error}
        </div>
      )}
      {[...groups].map(([title, members]) => (
        <SettingsGroup key={title} title={title}>
          {members.map((rule) => (
            <div key={rule.id} className="hd-reminder-settings__rule">
              <SettingsBlock>
                <Switch
                  label={rule.title}
                  hint={kindHint(rule, texts)}
                  isLabelFirst
                  checked={rule.enabled}
                  onChange={() => {
                    save(() => onChange(rule.id, { enabled: !rule.enabled }));
                  }}
                />
              </SettingsBlock>
              {rule.enabled && rule.kind !== "threshold" && (
                <TextSetting
                  label={texts.ruleDays}
                  hint={texts.ruleDaysHint}
                  value={rule.offsets.join(", ")}
                  commit={(text) => {
                    const offsets = parseOffsets(text);
                    if (offsets === null) return texts.ruleDaysInvalid;
                    save(() => onChange(rule.id, { offsets }));
                    return null;
                  }}
                />
              )}
              {rule.enabled && (
                <SettingsBlock>
                  <Switch
                    label={texts.ruleDesktop}
                    isLabelFirst
                    checked={rule.desktop}
                    onChange={() => {
                      save(() => onChange(rule.id, { desktop: !rule.desktop }));
                    }}
                  />
                </SettingsBlock>
              )}
              {rule.enabled && rule.canSend && (
                <SettingsBlock>
                  <Switch
                    label={texts.ruleOutbound}
                    hint={texts.ruleOutboundHint}
                    isLabelFirst
                    checked={rule.outbound}
                    onChange={() => {
                      save(() =>
                        onChange(rule.id, { outbound: !rule.outbound })
                      );
                    }}
                  />
                </SettingsBlock>
              )}
            </div>
          ))}
        </SettingsGroup>
      ))}
    </div>
  );
};

type ReminderGeneralSettingsProps = {
  /** The settings as the service's `settings()` answers them. */
  settings: ReminderSettings;
  /** Saves a change (the service's `setSettings`, or an IPC call to it). */
  onChange: (patch: Partial<ReminderSettings>) => Promise<unknown>;
};

/**
 * The settings of every rule: desktop notifications, the notification time, the daily digest,
 * and its time; with the note that reminders run while the
 * program is open.
 */
const ReminderGeneralSettings = ({
  settings,
  onChange,
}: ReminderGeneralSettingsProps): ReactElement => {
  const texts = useReminderTexts();
  const { error, save } = useSave(texts);
  const time =
    (field: "notifyTime" | "digestTime") =>
    (text: string): string | null => {
      if (!isTimeOfDay(text)) return texts.settingInvalidTime;
      save(() => onChange({ [field]: text }));
      return null;
    };
  return (
    <div className="hd-reminder-settings">
      {error !== null && (
        <div className="hd-reminder-settings__error" role="alert">
          {error}
        </div>
      )}
      <SettingsGroup title={texts.generalTitle}>
        <SettingsBlock>
          <Switch
            label={texts.settingDesktop}
            hint={texts.settingDesktopHint}
            isLabelFirst
            checked={settings.desktop}
            onChange={() => {
              save(() => onChange({ desktop: !settings.desktop }));
            }}
          />
        </SettingsBlock>
        <TextSetting
          label={texts.settingNotifyTime}
          hint={texts.settingNotifyTimeHint}
          value={settings.notifyTime}
          inputType="time"
          commit={time("notifyTime")}
        />
        <SettingsBlock>
          <Switch
            label={texts.settingDigest}
            hint={texts.settingDigestHint}
            isLabelFirst
            checked={settings.digest}
            onChange={() => {
              save(() => onChange({ digest: !settings.digest }));
            }}
          />
        </SettingsBlock>
        {settings.digest && (
          <TextSetting
            label={texts.settingDigestTime}
            value={settings.digestTime}
            inputType="time"
            commit={time("digestTime")}
          />
        )}
        <SettingsBlock>
          <p className="hd-reminder-settings__note">{texts.offlineNote}</p>
        </SettingsBlock>
      </SettingsGroup>
    </div>
  );
};

export type { ReminderGeneralSettingsProps, ReminderRuleSettingsProps };
export { ReminderGeneralSettings, ReminderRuleSettings };
