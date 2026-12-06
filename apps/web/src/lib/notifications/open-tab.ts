import type { TabOwnerKind } from '@minimalcorp/tsunagi-shared';
import type { NotificationTarget } from './types';

/** 開いている Task / Space の詳細で、別のタブへ切り替える要求（通知のクリック） */
const OPEN_TAB_EVENT = 'tsunagi:open-tab';

export function requestOpenTab(target: NotificationTarget): void {
  window.dispatchEvent(new CustomEvent<NotificationTarget>(OPEN_TAB_EVENT, { detail: target }));
}

/**
 * この持ち主（Task / Space）宛てのタブ切り替えの要求を購読する。戻り値で解除。
 * 持ち主の種類と ID が一致するものだけ渡す（Task と Space の ID が衝突しても取り違えない）
 */
export function subscribeOpenTab(
  ownerKind: TabOwnerKind,
  ownerId: string,
  handler: (tabId: string) => void
): () => void {
  const listener = (e: Event) => {
    const target = (e as CustomEvent<NotificationTarget>).detail;
    if (target.ownerKind === ownerKind && target.ownerId === ownerId) handler(target.tabId);
  };
  window.addEventListener(OPEN_TAB_EVENT, listener);
  return () => window.removeEventListener(OPEN_TAB_EVENT, listener);
}
