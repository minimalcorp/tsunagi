import type { AgentNotifyKind, TabOwnerKind } from '@minimalcorp/tsunagi-shared';

/** 通知の許可状態。unsupported: この環境では通知を出せない（非対応・secure context でない等） */
export type NotifyPermission = 'granted' | 'default' | 'denied' | 'unsupported';

/** 通知をクリックしたときに開く先（Task / Space の詳細のタブ） */
export interface NotificationTarget {
  ownerKind: TabOwnerKind;
  ownerId: string;
  tabId: string;
}

export interface NotificationMessage {
  kind: AgentNotifyKind;
  title: string;
  body: string;
  /** 同じ tag の通知は上書きされる（tabId。複数ウィンドウで開いていても 1 件になる） */
  tag: string;
  /** クリックで開く先。無ければ tsunagi の画面を前面に出すだけ（テスト通知） */
  target?: NotificationTarget;
}

/**
 * 通知の出し先（ブラウザ通知 / デスクトップアプリの OS 通知など）。
 * UI と通知ロジックはこの interface だけに依存し、実行環境に応じて実装を差し替える
 */
export interface Notifier {
  readonly kind: 'browser' | 'noop';
  getPermission(): NotifyPermission;
  /** 許可状態の変化（ブラウザのサイト設定での変更を含む）を購読する。戻り値で解除 */
  subscribePermission(listener: () => void): () => void;
  requestPermission(): Promise<NotifyPermission>;
  notify(message: NotificationMessage): void;
  /** 通知のクリックを購読する。戻り値で解除 */
  onActivate(handler: (target: NotificationTarget) => void): () => void;
}
