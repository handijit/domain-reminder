import {
  DEFAULT_TIME_ZONE,
  fillText,
  formatDateTime,
} from "@handijitcom/app-kit";
import { WriteButton } from "@handijitcom/app-kit/react";
import { nowUtc } from "@handijitcom/data";
import type {
  ReminderTexts,
  Reminder,
  ReminderCounts,
  ReminderId,
  ReminderPage,
  ReminderQuery,
  ReminderView,
} from "@handijitcom/domain-reminder";
import { dueLabel, snoozePresets } from "@handijitcom/domain-reminder";
import type { BadgeTone, SegmentOption } from "@handijitcom/ui";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Menu,
  SegmentedControl,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import { attempt } from "./attempt";
import { errorText, useReminderTexts } from "./texts-context";

/** What the panel calls: the service's methods, or IPC calls that reach them. */
type ReminderPanelApi = {
  list: (query: ReminderQuery) => Promise<ReminderPage>;
  counts: () => Promise<ReminderCounts>;
  snooze: (id: ReminderId, until: string) => Promise<unknown>;
  done: (id: ReminderId) => Promise<unknown>;
  reopen: (id: ReminderId) => Promise<unknown>;
  /** Deletes the user's own reminder; without it the panel offers no delete. */
  remove?: (id: ReminderId) => Promise<unknown>;
};

type ReminderPanelProps = {
  api: ReminderPanelApi;
  /** The user's notification time (`HH:MM`), for "tomorrow morning". Default `09:00`. */
  notifyTime?: string;
  /** Opens the record a reminder is about; without it there is no "open" button. */
  onOpen?: (reminder: Reminder) => void;
  /** Opens the program's form for a new reminder of the user's own. */
  onAdd?: () => void;
  /** The rules' titles by id, shown on each reminder. */
  ruleTitles?: Readonly<Record<string, string>>;
  /** Changing it reloads the list (after the service's `subscribe` fired). */
  refreshKey?: unknown;
  /** The list shown first. Default `due`. */
  initialView?: PanelView;
  /** Rows per page. Default 50. */
  pageSize?: number;
  /** The company's time zone, where days and times are shown. Default `Europe/Istanbul`. */
  timeZone?: string;
  /** The clock, as ISO 8601 UTC instants. Default `@handijitcom/data`'s `nowUtc`. */
  now?: () => string;
};

/** The panel's lists. */
type PanelView = Exclude<ReminderView, "all">;

const VIEWS: readonly PanelView[] = ["due", "upcoming", "snoozed", "closed"];

const TONE: Record<Reminder["severity"], BadgeTone> = {
  info: "neutral",
  warning: "warning",
  critical: "danger",
};

const countOf = (
  counts: ReminderCounts | null,
  view: PanelView
): number | null => {
  if (counts === null) return null;
  if (view === "due") return counts.due;
  if (view === "upcoming") return counts.upcoming;
  if (view === "snoozed") return counts.snoozed;
  return null;
};

type RowProps = {
  reminder: Reminder;
  texts: ReminderTexts;
  now: string;
  timeZone: string;
  notifyTime: string;
  ruleTitle: string;
  isBusy: boolean;
  onOpen: ((reminder: Reminder) => void) | undefined;
  canRemove: boolean;
  act: (id: ReminderId, work: () => Promise<unknown>) => void;
  api: ReminderPanelApi;
};

const ReminderRow = ({
  reminder,
  texts,
  now,
  timeZone,
  notifyTime,
  ruleTitle,
  isBusy,
  onOpen,
  canRemove,
  act,
  api,
}: RowProps): ReactElement => {
  const { id, status } = reminder;
  const isActive = status === "open" || status === "snoozed";
  const when = (instant: string): string =>
    formatDateTime(instant, { timeZone });
  const due = dueLabel(reminder, now, texts, timeZone);
  const label =
    reminder.ruleId === "" && reminder.dueAt !== null
      ? `${when(reminder.dueAt)} · ${due}`
      : due;
  const statusLine =
    status === "snoozed" && reminder.snoozedUntil !== null
      ? fillText(texts.snoozedUntil, { when: when(reminder.snoozedUntil) })
      : status === "resolved"
        ? texts.resolved
        : status === "done" && reminder.closedAt !== null
          ? fillText(texts.doneAt, { when: when(reminder.closedAt) })
          : null;
  return (
    <li
      className={`hd-reminders__item hd-reminders__item--${reminder.severity}`}
      aria-busy={isBusy || undefined}
    >
      <div className="hd-reminders__main">
        <div className="hd-reminders__title">{reminder.title}</div>
        <div className="hd-reminders__meta">
          <Badge tone={TONE[reminder.severity]}>{label}</Badge>
          {ruleTitle !== "" && (
            <span className="hd-reminders__rule">{ruleTitle}</span>
          )}
          {reminder.detail !== "" && <span>{reminder.detail}</span>}
        </div>
        {reminder.note !== "" && (
          <div className="hd-reminders__note">{reminder.note}</div>
        )}
        {statusLine !== null && (
          <div className="hd-reminders__status">{statusLine}</div>
        )}
      </div>
      <div className="hd-reminders__actions">
        {onOpen !== undefined && reminder.target !== null && (
          <Button
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.GHOST}
            onClick={() => {
              onOpen(reminder);
            }}
          >
            {texts.open}
          </Button>
        )}
        {isActive ? (
          <>
            <Menu
              label={fillText(texts.snoozeFor, { title: reminder.title })}
              trigger={
                <WriteButton
                  type="button"
                  size={UISize.SMALL}
                  variant={UIVariant.SECONDARY}
                  disabled={isBusy}
                >
                  {texts.snooze}
                </WriteButton>
              }
              items={snoozePresets(now, notifyTime, texts, timeZone).map(
                (preset) => ({
                  id: preset.id,
                  label: preset.label,
                  onSelect: () => {
                    act(id, () => api.snooze(id, preset.until));
                  },
                })
              )}
            />
            <WriteButton
              type="button"
              size={UISize.SMALL}
              variant={UIVariant.SECONDARY}
              disabled={isBusy}
              onClick={() => {
                act(id, () => api.done(id));
              }}
            >
              {texts.done}
            </WriteButton>
          </>
        ) : (
          <WriteButton
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.SECONDARY}
            disabled={isBusy}
            onClick={() => {
              act(id, () => api.reopen(id));
            }}
          >
            {texts.reopen}
          </WriteButton>
        )}
        {canRemove && reminder.ruleId === "" && (
          <WriteButton
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.GHOST}
            disabled={isBusy}
            onClick={() => {
              act(id, () =>
                (api.remove as (id: ReminderId) => Promise<unknown>)(id)
              );
            }}
          >
            {texts.remove}
          </WriteButton>
        )}
      </div>
    </li>
  );
};

/**
 * The reminder inbox: due, planned, snoozed and closed lists with their numbers, a Turkish-
 * folded search, and per reminder: snooze (one hour, three hours, tomorrow morning, next week),
 * done, reopen, open the record and, for the user's own, delete. Every list says what to do
 * when it is empty; a failed action says so and keeps the list.
 */
const ReminderPanel = ({
  api,
  notifyTime = "09:00",
  onOpen,
  onAdd,
  ruleTitles = {},
  refreshKey,
  initialView = "due",
  pageSize = 50,
  timeZone = DEFAULT_TIME_ZONE,
  now: clock = nowUtc,
}: ReminderPanelProps): ReactElement => {
  const texts = useReminderTexts();
  const [view, setView] = useState<PanelView>(initialView);
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<Reminder[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<ReminderCounts | null>(null);
  const [isLoading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<ReminderId>>(new Set());
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    Promise.all([
      api.list({ view, search, limit: pageSize }),
      api.counts(),
    ]).then(
      ([page, nextCounts]) => {
        if (!isCurrent) return;
        setItems(page.items);
        setTotal(page.total);
        setCounts(nextCounts);
        setLoadFailed(false);
        setLoading(false);
      },
      () => {
        if (!isCurrent) return;
        setLoadFailed(true);
        setLoading(false);
      }
    );
    return () => {
      isCurrent = false;
    };
  }, [api, view, search, pageSize, refreshKey, reload]);

  const loadMore = useCallback(() => {
    api.list({ view, search, limit: pageSize, offset: items.length }).then(
      (page) => {
        setItems((current) => [...current, ...page.items]);
        setTotal(page.total);
      },
      () => {
        setActionError(texts.loadFailed);
      }
    );
  }, [api, view, search, pageSize, items.length, texts]);

  const act = useCallback(
    (id: ReminderId, work: () => Promise<unknown>) => {
      setActionError(null);
      setBusy((current) => new Set(current).add(id));
      attempt(work)
        .then(
          () => {
            setReload((value) => value + 1);
          },
          (error: unknown) => {
            setActionError(errorText(error, texts));
          }
        )
        .finally(() => {
          setBusy((current) => {
            const next = new Set(current);
            next.delete(id);
            return next;
          });
        });
    },
    [texts]
  );

  const options: SegmentOption<PanelView>[] = VIEWS.map((value) => {
    const count = countOf(counts, value);
    return {
      value,
      label:
        count === null || count === 0
          ? texts.views[value]
          : `${texts.views[value]} (${String(count)})`,
    };
  });
  const now = clock();
  const empty = texts.empty[view];

  return (
    <section className="hd-reminders" aria-label={texts.panelTitle}>
      <div className="hd-reminders__toolbar">
        <SegmentedControl
          label={texts.viewsLabel}
          options={options}
          value={view}
          onChange={(next) => {
            setLoading(true);
            setView(next);
          }}
          size="sm"
        />
        <div className="hd-reminders__search">
          <Input
            type="search"
            size="sm"
            aria-label={texts.searchLabel}
            placeholder={texts.searchPlaceholder}
            value={search}
            onChange={(event) => {
              setLoading(true);
              setSearch(event.target.value);
            }}
          />
        </div>
        {onAdd !== undefined && (
          <WriteButton
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.SECONDARY}
            onClick={onAdd}
          >
            {texts.newReminder}
          </WriteButton>
        )}
      </div>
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
                setLoading(true);
                setReload((value) => value + 1);
              }}
            >
              {texts.retry}
            </Button>
          }
        />
      ) : items.length === 0 ? (
        isLoading ? (
          <div className="hd-reminders__loading" role="status">
            {texts.loading}
          </div>
        ) : (
          <EmptyState
            size="sm"
            title={search === "" ? empty.title : texts.noMatch}
            {...(search === "" ? { description: empty.description } : {})}
          />
        )
      ) : (
        <ul className="hd-reminders__list" aria-label={texts.views[view]}>
          {items.map((reminder) => (
            <ReminderRow
              key={reminder.id}
              reminder={reminder}
              texts={texts}
              now={now}
              timeZone={timeZone}
              notifyTime={notifyTime}
              ruleTitle={
                reminder.ruleId === ""
                  ? texts.ownReminder
                  : (ruleTitles[reminder.ruleId] ?? "")
              }
              isBusy={busy.has(reminder.id)}
              onOpen={onOpen}
              canRemove={api.remove !== undefined}
              act={act}
              api={api}
            />
          ))}
        </ul>
      )}
      {!loadFailed && items.length > 0 && items.length < total && (
        <div className="hd-reminders__more">
          <Button
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.SECONDARY}
            onClick={loadMore}
          >
            {texts.loadMore}
          </Button>
        </div>
      )}
    </section>
  );
};

export type { PanelView, ReminderPanelApi, ReminderPanelProps };
export { ReminderPanel };
