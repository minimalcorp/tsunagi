import type { Tab } from '@minimalcorp/tsunagi-shared';

/**
 * 詳細ページのサイドバー（Task / Space 共通）の並び順のグループ。
 * 許可待ち → 実行中 → 未読エラー → 未読成功 → 既読 の順に上へ出す
 */
export type SidebarGroup = 'waiting' | 'running' | 'error' | 'success' | 'read';

const GROUP_ORDER: Record<SidebarGroup, number> = {
  waiting: 0,
  running: 1,
  error: 2,
  success: 3,
  read: 4,
};

interface SidebarItem {
  tabs?: Tab[];
  updatedAt: string;
}

/**
 * 行のグループ。表示中の行は結果を確認済みとみなす（完了 → 既読化までの一瞬の未読を出さない）。
 * 許可待ちは表示中でもユーザーの操作待ちなので waiting のまま
 */
export function sidebarGroup(item: SidebarItem, isCurrent = false): SidebarGroup {
  const tabs = item.tabs ?? [];
  if (tabs.some((tab) => tab.status === 'waiting')) return 'waiting';
  if (tabs.some((tab) => tab.status === 'running')) return 'running';
  if (isCurrent) return 'read';
  const unread = tabs.filter((tab) => tab.unread);
  if (unread.some((tab) => tab.status === 'error')) return 'error';
  if (unread.some((tab) => tab.status === 'success')) return 'success';
  return 'read';
}

/** 最後に更新された時刻（本体とタブのうち新しい方。エージェントの実行で進む） */
function lastUpdated(item: SidebarItem): string {
  return (item.tabs ?? []).reduce(
    (latest, tab) => (tab.updatedAt > latest ? tab.updatedAt : latest),
    item.updatedAt
  );
}

/** グループ順、同じグループ内は更新が新しい順に並べる（元の配列は変えない） */
export function sortForSidebar<T extends SidebarItem & { id: string }>(
  items: T[],
  currentId?: string
): T[] {
  return items
    .map((item) => ({
      item,
      group: GROUP_ORDER[sidebarGroup(item, item.id === currentId)],
      updated: lastUpdated(item),
    }))
    .sort((a, b) => a.group - b.group || b.updated.localeCompare(a.updated))
    .map(({ item }) => item);
}
