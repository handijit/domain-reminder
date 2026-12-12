// The Electron entry: the desktop notifier over Electron's Notification class, which the
// program passes in from its main process. It imports neither electron nor Node.
export { createElectronNotifier } from "./electron/electron-notifier";
export type {
  ElectronNotifier,
  ElectronNotifierOptions,
  NotificationClassLike,
  NotificationLike,
  NotificationOptionsLike,
} from "./electron/electron-notifier";
