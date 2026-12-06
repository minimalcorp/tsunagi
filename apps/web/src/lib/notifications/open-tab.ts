import type { NotificationTarget } from './types';

/** 開いているタスク詳細で、別のタブへ切り替える要求（通知のクリック） */
const OPEN_TAB_EVENT = 'tsunagi:open-tab';

export function requestOpenTab(target: NotificationTarget): void {
  window.dispatchEvent(new CustomEvent<NotificationTarget>(OPEN_TAB_EVENT, { detail: target }));
}

/** タブ切り替えの要求を購読する。戻り値で解除 */
export function subscribeOpenTab(handler: (target: NotificationTarget) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<NotificationTarget>).detail);
  window.addEventListener(OPEN_TAB_EVENT, listener);
  return () => window.removeEventListener(OPEN_TAB_EVENT, listener);
}
