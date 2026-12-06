import type { NotificationMessage, NotificationTarget, Notifier, NotifyPermission } from './types';

/** Notification API（ブラウザ通知）。http では localhost / 127.0.0.1 でのみ使える（secure context） */
class BrowserNotifier implements Notifier {
  readonly kind = 'browser';
  private readonly activateHandlers = new Set<(target: NotificationTarget) => void>();
  private readonly permissionListeners = new Set<() => void>();
  /** 参照を保持しないと GC され change が届かなくなる */
  permissionStatus: PermissionStatus | null = null;

  constructor() {
    // ブラウザのサイト設定で許可・ブロックを変えたときも追従する（Permissions API が無ければ requestPermission 後のみ）
    navigator.permissions
      ?.query({ name: 'notifications' })
      .then((status) => {
        this.permissionStatus = status;
        status.addEventListener('change', () => this.emitPermission());
      })
      .catch(() => {
        // 非対応のブラウザでは変化を検知できない
      });
  }

  getPermission(): NotifyPermission {
    return Notification.permission;
  }

  subscribePermission(listener: () => void): () => void {
    this.permissionListeners.add(listener);
    return () => {
      this.permissionListeners.delete(listener);
    };
  }

  async requestPermission(): Promise<NotifyPermission> {
    const result = await Notification.requestPermission();
    this.emitPermission();
    return result;
  }

  notify(message: NotificationMessage): void {
    if (Notification.permission !== 'granted') return;
    // renotify: 同じタブの通知を上書きするときも改めて知らせる（型定義に無いため別に組み立てる）
    const options: NotificationOptions & { renotify?: boolean } = {
      body: message.body,
      tag: message.tag,
      icon: '/icon.png',
      renotify: true,
    };
    const notification = new Notification(message.title, options);
    notification.onclick = () => {
      window.focus();
      notification.close();
      const { target } = message;
      if (target) this.activateHandlers.forEach((handler) => handler(target));
    };
  }

  onActivate(handler: (target: NotificationTarget) => void): () => void {
    this.activateHandlers.add(handler);
    return () => {
      this.activateHandlers.delete(handler);
    };
  }

  private emitPermission(): void {
    this.permissionListeners.forEach((listener) => listener());
  }
}

/** 通知を出せない環境用 */
class NoopNotifier implements Notifier {
  readonly kind = 'noop';
  getPermission(): NotifyPermission {
    return 'unsupported';
  }
  subscribePermission(): () => void {
    return () => {};
  }
  async requestPermission(): Promise<NotifyPermission> {
    return 'unsupported';
  }
  notify(): void {}
  onActivate(): () => void {
    return () => {};
  }
}

let notifier: Notifier | null = null;

/** 実行環境に合った Notifier（クライアントでのみ呼ぶ）。デスクトップアプリ版はここで実装を差し替える */
export function getNotifier(): Notifier {
  if (!notifier) {
    notifier =
      typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext
        ? new BrowserNotifier()
        : new NoopNotifier();
  }
  return notifier;
}
