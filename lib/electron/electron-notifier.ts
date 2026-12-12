import type {
  ReminderNotification,
  ReminderNotifier,
} from "@handijitcom/domain-reminder";

// Electron's Notification, main process only:
// https://www.electronjs.org/docs/latest/api/notification
// (`isSupported()`, the constructor options `title`, `body`, `silent`, `icon`, `urgency`,
// `timeoutType`, the methods `show()` and `close()`, the events `click`, `close`, `failed`;
// `close` "is not guaranteed to be emitted in all cases where the notification is closed").
// Windows shows notifications only for an app with an AppUserModelID:
// https://www.electronjs.org/docs/latest/tutorial/notifications

/** The options of `new Notification(...)` the notifier sets. */
type NotificationOptionsLike = {
  title: string;
  body: string;
  silent: boolean;
  /** Linux and Windows. */
  urgency: "normal" | "critical" | "low";
  /** Linux and Windows: `never` keeps a critical reminder on screen. */
  timeoutType: "default" | "never";
  icon?: string;
};

/** The part of an Electron `Notification` the notifier uses. */
type NotificationLike = {
  show: () => void;
  close: () => void;
  on: (
    event: "click" | "close" | "failed",
    listener: (...args: never[]) => void
  ) => unknown;
};

/** Electron's `Notification` class (passed in; the package never imports electron). */
type NotificationClassLike = {
  new (options: NotificationOptionsLike): NotificationLike;
  isSupported: () => boolean;
};

/** Options of `createElectronNotifier`. */
type ElectronNotifierOptions = {
  /** `Notification` from `electron`, in the main process. */
  Notification: NotificationClassLike;
  /**
   * The user clicked a notification: typically show the main window and open the reminder
   * panel (or the record of a single reminder).
   */
  onClick?: (notification: ReminderNotification) => void;
  /**
   * The system refused to show one (macOS: an unsigned build; Windows: no AppUserModelID).
   * Default: ignored; the reminder is in the inbox anyway.
   */
  onFailed?: (error: string, notification: ReminderNotification) => void;
  /** The icon's path (Windows and Linux; macOS uses the app's). */
  icon?: string;
  /** Whether a notification plays no sound. Default: only `info` ones are silent. */
  silent?: (notification: ReminderNotification) => boolean;
  /**
   * How many notifications are kept for their events at most (1–1000). Electron does not
   * always emit `close`, so without a bound a long session would keep every notification it
   * ever showed; past the bound the oldest is let go (it stays on screen, its click is no
   * longer reported). Default 50.
   */
  maxKept?: number;
};

/** The notifier, with what it holds. */
type ElectronNotifier = ReminderNotifier & {
  /** Notifications kept for their events (shown, not yet closed, within `maxKept`). */
  active: () => number;
  /** Closes every notification still on screen (at quit). */
  closeAll: () => void;
};

/**
 * A desktop notifier over Electron's `Notification`: one system notification per request,
 * urgent and kept on screen when critical (Linux, Windows), with click and failure reported.
 * It keeps each notification until it closes or fails, because a collected notification no
 * longer fires its events, and at most `maxKept` of them, because `close` is not always
 * emitted. Where notifications are not supported it shows nothing (the reminder is in the
 * inbox anyway). On Windows the program must set its AppUserModelID (`app.setAppUserModelId`)
 * for notifications to appear. Throws `RangeError` for a `maxKept` outside 1–1000.
 */
const createElectronNotifier = ({
  Notification,
  onClick,
  onFailed,
  icon,
  silent = (notification) => notification.severity === "info",
  maxKept = 50,
}: ElectronNotifierOptions): ElectronNotifier => {
  if (!Number.isInteger(maxKept) || maxKept < 1 || maxKept > 1000) {
    throw new RangeError(
      `createElectronNotifier: maxKept must be an integer from 1 to 1000, received ${String(maxKept)}`
    );
  }
  // A Set keeps insertion order: the first entry is the oldest.
  const live = new Set<NotificationLike>();
  return {
    notify: (notification) => {
      if (!Notification.isSupported()) return;
      const critical = notification.severity === "critical";
      const shown = new Notification({
        title: notification.title,
        body: notification.body,
        silent: silent(notification),
        urgency: critical ? "critical" : "normal",
        timeoutType: critical ? "never" : "default",
        ...(icon === undefined ? {} : { icon }),
      });
      live.add(shown);
      if (live.size > maxKept) {
        live.delete(live.values().next().value as NotificationLike);
      }
      shown.on("click", () => {
        onClick?.(notification);
      });
      shown.on("close", () => {
        live.delete(shown);
      });
      shown.on("failed", (...args: never[]) => {
        live.delete(shown);
        onFailed?.(String(args[1] as unknown), notification);
      });
      shown.show();
    },
    active: () => live.size,
    closeAll: () => {
      for (const shown of [...live]) {
        live.delete(shown);
        shown.close();
      }
    },
  };
};

export type {
  ElectronNotifier,
  ElectronNotifierOptions,
  NotificationClassLike,
  NotificationLike,
  NotificationOptionsLike,
};
export { createElectronNotifier };
