import type { AgentNotifyEvent, AgentNotifyKind } from '@minimalcorp/tsunagi-shared';
import type { NotificationMessage } from './types';

const TITLE_PREFIX: Record<AgentNotifyKind, string> = {
  success: '完了',
  error: 'エラー',
  question: '応答待ち',
};

/** サーバーからの通知イベントを、表示する通知の内容にする */
export function toNotificationMessage(event: AgentNotifyEvent): NotificationMessage {
  const repo = `${event.owner}/${event.repo}`;
  return {
    kind: event.kind,
    title: `${TITLE_PREFIX[event.kind]}: ${event.taskTitle}`,
    body: event.tabName ? `${repo} ・ ${event.tabName}` : repo,
    tag: event.tabId,
    target: { taskId: event.taskId, tabId: event.tabId },
  };
}

/** 設定画面・オンボーディングのテスト通知 */
export const TEST_NOTIFICATION: NotificationMessage = {
  kind: 'success',
  title: 'テスト通知',
  body: 'タスクの完了や質問をこのようにお知らせします',
  tag: 'tsunagi-test',
};
