import type { Tab } from '@minimalcorp/tsunagi-shared';
import { agentTabForMode } from '@/components/agent-tabs';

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
