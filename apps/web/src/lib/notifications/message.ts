import type {
  AgentNotifyEvent,
  AgentNotifyKind,
  SpaceAgentNotifyEvent,
  TaskAgentNotifyEvent,
} from '@minimalcorp/tsunagi-shared';
import type { NotificationMessage, NotificationTarget } from './types';

const TITLE_PREFIX: Record<AgentNotifyKind, string> = {
  success: '完了',
  error: 'エラー',
  question: '応答待ち',
};

/** 開く先の詳細ページのパス（Task: /tasks/:id / Space: /spaces/:id） */
export function ownerPagePath(target: Pick<NotificationTarget, 'ownerKind' | 'ownerId'>): string {
  const base = target.ownerKind === 'task' ? '/tasks' : '/spaces';
  return `${base}/${encodeURIComponent(target.ownerId)}`;
}

/** 本文: 場所（Task: owner/repo、Space: ディレクトリ名）とタブ名 */
function withTabName(location: string, tabName: string | null): string {
  return tabName ? `${location} ・ ${tabName}` : location;
}

function taskMessage(event: TaskAgentNotifyEvent) {
  return {
    title: event.taskTitle,
    body: withTabName(`${event.owner}/${event.repo}`, event.tabName),
    target: { ownerKind: 'task', ownerId: event.taskId, tabId: event.tabId } as const,
  };
}

function spaceMessage(event: SpaceAgentNotifyEvent) {
  const directory = event.path.split('/').filter(Boolean).pop() ?? event.path;
  return {
    title: event.spaceTitle,
    body: withTabName(directory, event.tabName),
    target: { ownerKind: 'space', ownerId: event.spaceId, tabId: event.tabId } as const,
  };
}

/** サーバーからの通知イベントを、表示する通知の内容にする */
export function toNotificationMessage(event: AgentNotifyEvent): NotificationMessage {
  const { title, body, target } =
    event.ownerKind === 'task' ? taskMessage(event) : spaceMessage(event);
  return {
    kind: event.kind,
    title: `${TITLE_PREFIX[event.kind]}: ${title}`,
    body,
    tag: event.tabId,
    target,
  };
}

/** 設定画面・オンボーディングのテスト通知 */
export const TEST_NOTIFICATION: NotificationMessage = {
  kind: 'success',
  title: 'テスト通知',
  body: 'タスクの完了や質問をこのようにお知らせします',
  tag: 'tsunagi-test',
};
