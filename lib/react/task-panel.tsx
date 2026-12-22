import {
  DEFAULT_TIME_ZONE,
  daysUntil,
  fillText,
  formatDateTime,
  formatDay,
  todayIso,
} from "@handijitcom/app-kit";
import { WriteButton } from "@handijitcom/app-kit/react";
import { isServiceError, nowUtc } from "@handijitcom/data";
import type {
  ReminderTexts,
  ReminderTarget,
  Task,
  TaskId,
  TaskInput,
  TaskPage,
  TaskQuery,
  TaskStatus,
} from "@handijitcom/domain-reminder";
import type { BadgeTone, SegmentOption, SelectOption } from "@handijitcom/ui";
import {
  Badge,
  Button,
  DateField,
  EmptyState,
  Field,
  Input,
  PromptDialog,
  SegmentedControl,
  Select,
  Textarea,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { FormEvent, ReactElement } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import { attempt } from "./attempt";
import { errorText, useReminderTexts } from "./texts-context";

/** What the task panel calls: the service's task methods, or IPC calls that reach them. */
type TaskPanelApi = {
  listTasks: (query: TaskQuery) => Promise<TaskPage>;
  addTask: (input: TaskInput) => Promise<unknown>;
  completeTask: (
    id: TaskId,
    version: number,
    resultNote?: string
  ) => Promise<unknown>;
  cancelTask: (
    id: TaskId,
    version: number,
    resultNote?: string
  ) => Promise<unknown>;
  reopenTask: (id: TaskId, version: number) => Promise<unknown>;
};

/** A user a task can be assigned to. */
type TaskAssignee = { id: string; name: string };

type TaskPanelProps = {
  api: TaskPanelApi;
  /** Only the tasks of this record, and new tasks are about it (its detail screen). */
  target?: ReminderTarget;
  /** The users a task can be assigned to; without them there is no assignee field, and no "unassigned" on a row. */
  assignees?: readonly TaskAssignee[];
  /** Opens the record a task is about; without it there is no "open" button. */
  onOpen?: (task: Task) => void;
  /** Changing it reloads the list (after the service's `subscribe` fired). */
  refreshKey?: unknown;
  /** Rows per page. Default 50. */
  pageSize?: number;
  /** The company's time zone, where days and times are shown. Default `Europe/Istanbul`. */
  timeZone?: string;
  /** The clock, as ISO 8601 UTC instants. Default `@handijitcom/data`'s `nowUtc`. */
  now?: () => string;
};

type TaskView = TaskStatus | "all";

const VIEWS: readonly TaskView[] = ["open", "done", "cancelled", "all"];

type Closing = { task: Task; status: "done" | "cancelled" };

type TaskFormProps = {
  texts: ReminderTexts;
  assignees: readonly TaskAssignee[] | undefined;
  onSubmit: (input: TaskInput) => Promise<unknown>;
  onCancel: () => void;
};

/** The new task form: title, description, due date and, when given, the assignee. */
const TaskForm = ({
  texts,
  assignees,
  onSubmit,
  onCancel,
}: TaskFormProps): ReactElement => {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [assignee, setAssignee] = useState("");
  const [titleError, setTitleError] = useState<string | undefined>();
  const [dateError, setDateError] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // The button that opened it is gone: the caret goes to the title.
  useEffect(() => {
    form.current?.querySelector("input")?.focus();
  }, []);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const hasTitle = title.trim() !== "";
    setTitleError(hasTitle ? undefined : texts.errors.titleRequired);
    setDateError(undefined);
    if (!hasTitle) return;
    setSaving(true);
    setSaveError(null);
    attempt(() =>
      onSubmit({
        title: title.trim(),
        description: description.trim(),
        dueDate: dueDate === "" ? null : dueDate,
        assigneeUserId: assignee === "" ? null : assignee,
      })
    )
      .catch((error: unknown) => {
        // A refused field is said under it; anything else above the buttons.
        const issue = isServiceError(error)
          ? error.fields.find((field) => field.field === "dueDate")
          : undefined;
        if (issue === undefined) setSaveError(errorText(error, texts));
        else setDateError(issue.message);
      })
      .finally(() => {
        setSaving(false);
      });
  };

  const options: SelectOption<string>[] = [
    { value: "", label: texts.taskUnassigned },
    ...(assignees ?? []).map((user) => ({ value: user.id, label: user.name })),
  ];

  return (
    <form ref={form} className="hd-reminder-form" onSubmit={submit} noValidate>
      <Field label={texts.taskTitle} error={titleError} isRequired>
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
      <Field label={texts.taskDescription}>
        {(props) => (
          <Textarea
            {...props}
            rows={2}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
            }}
          />
        )}
      </Field>
      <div className="hd-reminder-form__when">
        <Field label={texts.taskDueDate} error={dateError}>
          {(props) => (
            <DateField
              {...props}
              value={dueDate}
              onChange={(event) => {
                setDueDate(event.target.value);
              }}
            />
          )}
        </Field>
        {assignees !== undefined && (
          <Field label={texts.taskAssignee}>
            {(props) => (
              <Select<string>
                {...props}
                label={texts.taskAssignee}
                value={assignee}
                onChange={setAssignee}
                options={options}
              />
            )}
          </Field>
        )}
      </div>
      {saveError !== null && (
        <div className="hd-reminder-form__error" role="alert">
          {saveError}
        </div>
      )}
      <div className="hd-reminder-form__actions">
        <Button type="button" variant={UIVariant.SECONDARY} onClick={onCancel}>
          {texts.cancel}
        </Button>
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

/**
 * The task list (the service engine's `messaging.task`): open, done, cancelled and all tasks, a Turkish-folded search, a
 * new task form, and per task: complete or cancel with a result note, reopen, open the record.
 * A due date that has passed is marked; a refused action says why and keeps the list.
 * The page keeps its one primary button: the panel's own is only the open form's "Kaydet".
 */
const TaskPanel = ({
  api,
  target,
  assignees,
  onOpen,
  refreshKey,
  pageSize = 50,
  timeZone = DEFAULT_TIME_ZONE,
  now: clock = nowUtc,
}: TaskPanelProps): ReactElement => {
  const texts = useReminderTexts();
  const [view, setView] = useState<TaskView>("open");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<TaskPage | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isAdding, setAdding] = useState(false);
  const [closing, setClosing] = useState<Closing | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    api
      .listTasks({
        status: view,
        search,
        limit: pageSize,
        ...(target === undefined ? {} : { target }),
      })
      .then(
        (next) => {
          if (!isCurrent) return;
          setPage(next);
          setLoadFailed(false);
        },
        () => {
          if (isCurrent) setLoadFailed(true);
        }
      );
    return () => {
      isCurrent = false;
    };
  }, [api, view, search, pageSize, target, refreshKey, reload]);

  const act = useCallback(
    (work: () => unknown) => {
      setActionError(null);
      attempt(work).then(
        () => {
          setReload((value) => value + 1);
        },
        (error: unknown) => {
          setActionError(errorText(error, texts));
        }
      );
    },
    [texts]
  );

  const nameOf = (userId: string | null): string =>
    userId === null
      ? texts.taskUnassigned
      : (assignees?.find((user) => user.id === userId)?.name ?? userId);
  const today = todayIso(clock(), timeZone);
  const options: SegmentOption<TaskView>[] = VIEWS.map((value) => ({
    value,
    label: value === "all" ? texts.views.all : texts.taskStatuses[value],
  }));
  const items = page?.items ?? [];

  return (
    <section className="hd-reminders" aria-label={texts.tasksTitle}>
      <div className="hd-reminders__toolbar">
        <SegmentedControl
          label={texts.taskViewsLabel}
          options={options}
          value={view}
          onChange={setView}
          size="sm"
        />
        <div className="hd-reminders__search">
          <Input
            type="search"
            size="sm"
            aria-label={texts.taskSearchLabel}
            placeholder={texts.searchPlaceholder}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
        {!isAdding && (
          <WriteButton
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.SECONDARY}
            onClick={() => {
              setAdding(true);
            }}
          >
            {texts.newTask}
          </WriteButton>
        )}
      </div>
      {isAdding && (
        <TaskForm
          texts={texts}
          assignees={assignees}
          onCancel={() => {
            setAdding(false);
          }}
          onSubmit={async (input) => {
            await api.addTask(
              target === undefined ? input : { ...input, target }
            );
            setAdding(false);
            setReload((value) => value + 1);
          }}
        />
      )}
      {actionError !== null && (
        <div className="hd-reminders__error" role="alert">
          {actionError}
        </div>
      )}
      {loadFailed ? (
        <EmptyState
          tone="error"
          size="sm"
          title={texts.loadFailed}
          action={
            <Button
              type="button"
              size={UISize.SMALL}
              variant={UIVariant.SECONDARY}
              onClick={() => {
                setReload((value) => value + 1);
              }}
            >
              {texts.retry}
            </Button>
          }
        />
      ) : page === null ? (
        <div className="hd-reminders__loading" role="status">
          {texts.loading}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          size="sm"
          title={search === "" ? texts.taskEmpty.title : texts.noMatch}
          {...(search === ""
            ? { description: texts.taskEmpty.description }
            : {})}
        />
      ) : (
        <ul className="hd-reminders__list" aria-label={texts.tasksTitle}>
          {items.map((task) => {
            const isOpen = task.status === "open";
            const days =
              task.dueDate === null ? null : daysUntil(task.dueDate, today);
            const tone: BadgeTone =
              !isOpen || days === null
                ? "neutral"
                : days < 0
                  ? "danger"
                  : days <= 1
                    ? "warning"
                    : "neutral";
            return (
              <li
                key={task.id}
                className={`hd-reminders__item hd-reminders__item--${tone === "danger" ? "critical" : tone === "warning" ? "warning" : "info"}`}
              >
                <div className="hd-reminders__main">
                  <div className="hd-reminders__title">{task.title}</div>
                  <div className="hd-reminders__meta">
                    <Badge tone={tone}>
                      {task.dueDate === null
                        ? texts.taskNoDueDate
                        : formatDay(task.dueDate)}
                    </Badge>
                    {(assignees !== undefined ||
                      task.assigneeUserId !== null) && (
                      <span className="hd-reminders__rule">
                        {nameOf(task.assigneeUserId)}
                      </span>
                    )}
                    {!isOpen && <span>{texts.taskStatuses[task.status]}</span>}
                  </div>
                  {task.description !== "" && (
                    <div className="hd-reminders__note">{task.description}</div>
                  )}
                  {task.resultNote !== "" && (
                    <div className="hd-reminders__note">{task.resultNote}</div>
                  )}
                  {task.closedAt !== null && (
                    <div className="hd-reminders__status">
                      {fillText(texts.taskClosedAt, {
                        when: formatDateTime(task.closedAt, { timeZone }),
                      })}
                    </div>
                  )}
                </div>
                <div className="hd-reminders__actions">
                  {onOpen !== undefined && task.target !== null && (
                    <Button
                      type="button"
                      size={UISize.SMALL}
                      variant={UIVariant.GHOST}
                      onClick={() => {
                        onOpen(task);
                      }}
                    >
                      {texts.open}
                    </Button>
                  )}
                  {isOpen ? (
                    <>
                      <WriteButton
                        type="button"
                        size={UISize.SMALL}
                        variant={UIVariant.GHOST}
                        onClick={() => {
                          setClosing({ task, status: "cancelled" });
                        }}
                      >
                        {texts.taskCancel}
                      </WriteButton>
                      <WriteButton
                        type="button"
                        size={UISize.SMALL}
                        variant={UIVariant.SECONDARY}
                        onClick={() => {
                          setClosing({ task, status: "done" });
                        }}
                      >
                        {texts.taskComplete}
                      </WriteButton>
                    </>
                  ) : (
                    <WriteButton
                      type="button"
                      size={UISize.SMALL}
                      variant={UIVariant.SECONDARY}
                      onClick={() => {
                        act(() => api.reopenTask(task.id, task.version));
                      }}
                    >
                      {texts.taskReopen}
                    </WriteButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <PromptDialog
        isOpen={closing !== null}
        onClose={() => {
          setClosing(null);
        }}
        title={
          closing?.status === "cancelled"
            ? texts.taskCancel
            : texts.taskComplete
        }
        description={closing?.task.title}
        label={texts.taskResult}
        inputMode="multiline"
        submitLabel={texts.save}
        cancelLabel={texts.cancel}
        onSubmit={(note) => {
          const current = closing as Closing;
          setClosing(null);
          act(() =>
            current.status === "done"
              ? api.completeTask(current.task.id, current.task.version, note)
              : api.cancelTask(current.task.id, current.task.version, note)
          );
        }}
      />
    </section>
  );
};

export type { TaskAssignee, TaskPanelApi, TaskPanelProps };
export { TaskPanel };
