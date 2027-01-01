import {
  CheckCircle2,
  Circle,
  Loader2,
  MessageSquare,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { SpaceStatus, Tab } from '@minimalcorp/tsunagi-shared';
import { agentTabForMode } from '@/components/agent-tabs';
import type { UnreadKind } from '@/lib/agent-status';

export const STATUS_STYLES: Record<SpaceStatus, string> = {
  backlog: 'bg-muted text-muted-foreground',
  planning: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  coding: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  reviewing: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
  done: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
};

type AgentState = 'running' | 'waiting' | 'error' | 'success';

/** 実行ステータスのアイコン */
export const AGENT_STATE: Record<
  AgentState,
  { icon: LucideIcon; className: string; label: string }
> = {
  running: { icon: Loader2, className: 'text-primary animate-spin', label: 'Running' },
  waiting: { icon: MessageSquare, className: 'text-warning', label: 'Waiting for your input' },
  error: { icon: XCircle, className: 'text-destructive', label: 'Failed' },
  success: { icon: CheckCircle2, className: 'text-success', label: 'Finished' },
};

export const IDLE_STATE = { icon: Circle, className: 'text-muted-foreground', label: 'Idle' };

/** 未読マーカー（行左端のバー）の色とラベル */
export const UNREAD_MARKER: Record<UnreadKind, { className: string; label: string }> = {
  success: { className: 'bg-unread-success', label: 'Finished, not opened yet' },
  error: { className: 'bg-unread-error', label: 'Failed, not opened yet' },
  waiting: { className: 'bg-unread-waiting', label: 'Waiting for your input' },
};

export function agentState(tabs: Tab[]): AgentState | null {
  if (tabs.length === 0) return null;
  if (tabs.some((t) => t.status === 'running')) return 'running';
  if (tabs.some((t) => t.status === 'waiting')) return 'waiting';
  if (tabs.some((t) => t.status === 'error')) return 'error';
  if (tabs.every((t) => t.status === 'success')) return 'success';
  return null;
}

/** ホームディレクトリ配下を ~ で短く表示する（サーバーのホームは不明なため /home/<user> / /Users/<user> から推定） */
export function shortenPath(path: string): string {
  const match = path.match(/^(\/home\/[^/]+|\/Users\/[^/]+|\/root)(\/.*)?$/);
  return match ? `~${match[2] ?? ''}` : path;
}

/** 削除を拒否する時の toast の本文 */
export function busyMessage(
  title: string,
  tabs: Pick<Tab, 'mode' | 'name' | 'autoName'>[]
): string {
  const labels = tabs
    .map((tab) => {
      const agent = agentTabForMode(tab.mode).label;
      const name = tab.name ?? tab.autoName;
      return name ? `${agent} · ${name}` : agent;
    })
    .join(', ');
  return `「${title}」で実行中の agent があります${labels ? `（${labels}）` : ''}。停止してから削除してください。`;
}
