import type { TabOwner } from '@/lib/tab-owner';

/**
 * Task / Space の詳細で最後に選択していたタブ。
 * 他の Task / Space から戻ってきた時・再読み込みした時に同じタブを開くため、sessionStorage（ブラウザのタブ単位）に保持する。
 */
type Owner = Pick<TabOwner, 'kind' | 'id'>;

const storageKey = ({ kind, id }: Owner) => `tsunagi:active-tab:${kind}:${id}`;

export function loadLastActiveTab(owner: Owner): string | undefined {
  try {
    return sessionStorage.getItem(storageKey(owner)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveLastActiveTab(owner: Owner, tabId: string): void {
  try {
    sessionStorage.setItem(storageKey(owner), tabId);
  } catch {
    // sessionStorage が使えない環境では保持しない（先頭のタブが開く）
  }
}
