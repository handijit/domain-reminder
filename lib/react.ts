// The React entry: the reminder inbox, the task list, the form of the user's own reminder and
// the settings panels, built from @handijitcom/ui and @handijitcom/app-kit. It reaches the pure
// entry by its published name; the data comes through the props (the service, or its client
// over IPC).
export { FollowupResultDialog } from "./react/followup-result-dialog";
export type { FollowupResultDialogProps } from "./react/followup-result-dialog";
export { ReminderForm } from "./react/reminder-form";
export type { ReminderFormProps } from "./react/reminder-form";
export { ReminderPanel } from "./react/reminder-panel";
export type {
  PanelView,
  ReminderPanelApi,
  ReminderPanelProps,
} from "./react/reminder-panel";
export {
  ReminderGeneralSettings,
  ReminderRuleSettings,
} from "./react/reminder-settings";
export type {
  ReminderGeneralSettingsProps,
  ReminderRuleSettingsProps,
} from "./react/reminder-settings";
export { TaskPanel } from "./react/task-panel";
export type {
  TaskAssignee,
  TaskPanelApi,
  TaskPanelProps,
} from "./react/task-panel";
export { ReminderTextsProvider, useReminderTexts } from "./react/texts-context";
export type { ReminderTextsProviderProps } from "./react/texts-context";
