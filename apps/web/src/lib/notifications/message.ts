import type {
  AgentNotifyEvent,
  AgentNotifyKind,
  OrgAgentNotifyEvent,
  SpaceAgentNotifyEvent,
  TaskAgentNotifyEvent,
} from '@minimalcorp/tsunagi-shared';
import type { NotificationMessage, NotificationTarget } from './types';

const TITLE_PREFIX: Record<AgentNotifyKind, string> = {
  success: '完了',
  error: 'エラー',
  question: '応答待ち',
};

/** 本文: 場所（Task: owner/repo、Space: ディレクトリ名）とタブ名 */
function withTabName(location: string, tabName: string | null): string {
  return tabName ? `${location} ・ ${tabName}` : location;
}

function taskMessage(event: TaskAgentNotifyEvent) {
  return {
    title: event.taskTitle,
    body: withTabName(`${event.owner}/${event.repo}`, event.tabName),
    owner: { kind: 'task', id: event.taskId } as const,
  };
}

function spaceMessage(event: SpaceAgentNotifyEvent) {
  const directory = event.path.split('/').filter(Boolean).pop() ?? event.path;
  return {
    title: event.spaceTitle,
    body: withTabName(directory, event.tabName),
    owner: { kind: 'space', id: event.spaceId } as const,
  };
}

function orgMessage(event: OrgAgentNotifyEvent) {
  return {
    title: event.org,
    body: event.repo ?? event.org,
    owner: { kind: 'org', id: event.org } as const,
  };
}

function ownerMessage(event: AgentNotifyEvent) {
  switch (event.ownerKind) {
    case 'task':
      return taskMessage(event);
    case 'space':
      return spaceMessage(event);
    case 'org':
      return orgMessage(event);
  }
}

/** サーバーからの通知イベントを、表示する通知の内容にする */
export function toNotificationMessage(
  event: AgentNotifyEvent
): NotificationMessage & { target: NotificationTarget } {
  const { title, body, owner } = ownerMessage(event);
  return {
    title: `${TITLE_PREFIX[event.kind]}: ${title}`,
    body,
    tag: event.tabId,
    target: { owner, tabId: event.tabId },
  };
}

/** 設定画面・オンボーディングのテスト通知 */
export const TEST_NOTIFICATION: NotificationMessage = {
  title: 'テスト通知',
  body: 'エージェントの完了や質問をこのようにお知らせします',
  tag: 'tsunagi-test',
};
