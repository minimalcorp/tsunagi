import type { Space, Tab } from '@minimalcorp/tsunagi-shared';

export type TabStatus = 'idle' | 'running' | 'waiting' | 'success' | 'error';

/**
 * Get the current agent tab status
 * Returns the status directly from the tab object
 */
export function getAgentStatus(tab: Tab): TabStatus {
  return tab.status;
}

/**
 * Check if a tab is in a terminal state (success or error)
 */
export function isTerminalState(status: TabStatus): boolean {
  return status === 'success' || status === 'error';
}

/**
 * Check if a tab can accept new messages
 */
export function canSendMessage(tab: Tab): boolean {
  return tab.status !== 'running';
}

/**
 * status から未読フラグを導出する（undefined = 未読状態を変えない）。
 * サーバ側 (apps/server/src/routes/hooks.ts の unreadForStatus) と同じルール。
 * リアルタイム更新は status-changed イベントしか流れてこないため、web 側でも同じ導出を行う。
 */
export function unreadForStatus(status: TabStatus): boolean | undefined {
  if (isTerminalState(status)) return true;
  if (status === 'running' || status === 'idle') return false;
  // waiting は未読状態を変えない
  return undefined;
}

/** 一覧の行の左端に出す未確認マーカーの種類 */
export type UnreadKind = 'success' | 'error' | 'waiting';

/**
 * 未確認マーカーの種類を返す（null = マーカーなし）。
 * 優先順位は agentState（space-ui.ts）と揃える: running > waiting > error > success。
 * waiting（許可待ち）は未読フラグではなく status から判定する。ユーザーの入力を
 * 待って止まっている状態なので、開いたかどうかに関わらず一覧で気付けるようにする。
 */
export function unreadKind({ tabs }: Pick<Space, 'tabs'>): UnreadKind | null {
  if (tabs.length === 0) return null;
  if (tabs.some((tab) => tab.status === 'running')) return null;
  if (tabs.some((tab) => tab.status === 'waiting')) return 'waiting';

  const unread = tabs.filter((tab) => tab.unread);
  if (unread.some((tab) => tab.status === 'error')) return 'error';
  if (unread.some((tab) => tab.status === 'success')) return 'success';
  return null;
}

/** 未確認マーカーが出る状態か（ヘッダーの件数に使う） */
export function hasUnreadResult(space: Pick<Space, 'tabs'>): boolean {
  return unreadKind(space) !== null;
}
