'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Tab } from '@minimalcorp/tsunagi-shared';
import type { TabCreateOptions } from '@/components/TerminalPanel';
import { apiUrl } from '@/lib/api-url';
import { loadLastActiveTab, saveLastActiveTab } from '@/lib/last-active-tab';
import { ownerApiPath, type TabOwner } from '@/lib/tab-owner';
import { subscribeOpenTab } from '@/lib/notifications/open-tab';
import { useToast } from '@/hooks/useToast';

/**
 * タスク / Space の詳細のタブ操作（作成・削除・名前変更・File タブの差し替えと既読化）。
 * タブ自体の操作は持ち主によらず同じで、API のパスだけが変わる。
 * requestedTabId: 開いたときに選ぶタブ（URL の ?tab=。通知のクリックから開いたとき）
 */
export function useOwnerTabs(owner: Pick<TabOwner, 'kind' | 'id'>, requestedTabId?: string) {
  const toast = useToast();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | undefined>();
  const base = ownerApiPath(owner);
  const { kind, id } = owner;

  /**
   * サーバーから受け取ったタブ一覧で置き換える。選択中のタブが無ければ（開いた直後・消された）、
   * 指定のタブ、前回選択していたタブ、先頭の順で選ぶ
   */
  const replaceTabs = useCallback(
    (nextTabs: Tab[]) => {
      const exists = (tabId: string | undefined) =>
        tabId !== undefined && nextTabs.some((t) => t.tab_id === tabId);
      setTabs(nextTabs);
      setActiveTabId((current) => {
        if (exists(current)) return current;
        if (exists(requestedTabId)) return requestedTabId;
        const lastTabId = loadLastActiveTab({ kind, id });
        return exists(lastTabId) ? lastTabId : nextTabs[0]?.tab_id;
      });
    },
    [requestedTabId, kind, id]
  );

  // 他の Task / Space から戻ってきた時に同じタブを開けるよう、選択中のタブを覚えておく
  useEffect(() => {
    if (activeTabId) saveLastActiveTab({ kind, id }, activeTabId);
  }, [kind, id, activeTabId]);

  // 通知のクリック: この Task / Space を開いたままなら、URL を変えずにタブだけ切り替える。
  // 通知の後に閉じたタブなら、今のタブのままにする
  useEffect(
    () =>
      subscribeOpenTab({ kind, id }, (tabId) => {
        if (tabs.some((t) => t.tab_id === tabId)) setActiveTabId(tabId);
      }),
    [kind, id, tabs]
  );

  // タブ作成（新規tab_idを返す。file は同じファイルのタブがあればそれを返す）
  const handleTabCreate = async (
    mode: Tab['mode'] = 'claude',
    options: TabCreateOptions = {}
  ): Promise<string | undefined> => {
    try {
      const response = await fetch(apiUrl(`${base}/tabs`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, ...options }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        if (mode === 'file') {
          toast.error(undefined, 'ファイルを開けませんでした', body.error ?? response.statusText);
          return undefined;
        }
        throw new Error(body.error ?? 'Failed to create tab');
      }

      const data = await response.json();
      const newTab = data.data.tab;

      setTabs((prev) => {
        if (prev.some((t) => t.tab_id === newTab.tab_id)) return prev;
        return [...prev, newTab];
      });
      setActiveTabId(newTab.tab_id);
      return newTab.tab_id;
    } catch (error) {
      console.error('Failed to create tab:', error);
      return undefined;
    }
  };

  // File タブの表示ファイル差し替え（相対リンク）。既に開いているファイルならそのタブへ切り替える
  const handleFileNavigate = async (tabId: string, filePath: string) => {
    const opened = tabs.find((t) => t.mode === 'file' && t.filePath === filePath);
    if (opened) {
      setActiveTabId(opened.tab_id);
      return;
    }
    try {
      const response = await fetch(apiUrl(`${base}/tabs/${tabId}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? response.statusText);
      const updated = body.data.tab as Tab;
      setTabs((prev) => prev.map((t) => (t.tab_id === tabId ? updated : t)));
    } catch (error) {
      toast.error(
        undefined,
        'ファイルを開けませんでした',
        error instanceof Error ? error.message : undefined
      );
    }
  };

  // File タブの未読（エージェントが開いたファイル）は、そのタブを表示した時に落とす
  const activeTab = tabs.find((t) => t.tab_id === activeTabId);
  const unreadFileTabId = activeTab?.mode === 'file' && activeTab.unread ? activeTab.tab_id : null;
  useEffect(() => {
    if (!unreadFileTabId) return;
    fetch(apiUrl(`${base}/tabs/${unreadFileTabId}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unread: false }),
    })
      .then(() =>
        setTabs((prev) =>
          prev.map((t) => (t.tab_id === unreadFileTabId ? { ...t, unread: false } : t))
        )
      )
      .catch(() => {
        // 既読化の失敗は表示に影響しない
      });
  }, [base, unreadFileTabId]);

  // タブ削除
  const handleTabDelete = async (tab_id: string) => {
    try {
      const response = await fetch(apiUrl(`${base}/tabs/${tab_id}`), { method: 'DELETE' });
      if (!response.ok) throw new Error('Failed to delete tab');

      setTabs((prev) => prev.filter((t) => t.tab_id !== tab_id));
      // アクティブタブが削除された場合、次のタブを選択
      if (activeTabId === tab_id) {
        const remaining = tabs.filter((t) => t.tab_id !== tab_id);
        setActiveTabId(remaining[0]?.tab_id);
      }
    } catch (error) {
      console.error('Failed to delete tab:', error);
    }
  };

  // タブ名変更（空文字で名前を外す）。先に表示を変え、失敗したら戻す
  const handleTabRename = async (tab_id: string, name: string) => {
    const previous = tabs.find((t) => t.tab_id === tab_id)?.name;
    const optimistic = name.trim() || undefined;
    setTabs((prev) => prev.map((t) => (t.tab_id === tab_id ? { ...t, name: optimistic } : t)));
    try {
      const response = await fetch(apiUrl(`${base}/tabs/${tab_id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? 'Failed to rename tab');
      }
    } catch (error) {
      console.error('Failed to rename tab:', error);
      // 失敗までの間に別の画面・MCP で付いた名前は上書きしない
      setTabs((prev) =>
        prev.map((t) =>
          t.tab_id === tab_id && t.name === optimistic ? { ...t, name: previous } : t
        )
      );
      toast.error(
        undefined,
        'Failed to rename tab',
        error instanceof Error ? error.message : undefined
      );
    }
  };

  return {
    tabs,
    activeTabId,
    setActiveTabId,
    replaceTabs,
    handleTabCreate,
    handleFileNavigate,
    handleTabDelete,
    handleTabRename,
  };
}

/** 作業ディレクトリを外部の Terminal / VS Code で開く（Task は owner/repo/branch、Space は spaceId） */
export async function openExternally(
  commandType: 'terminal' | 'vscode',
  target: { owner: string; repo: string; branch: string } | { spaceId: string }
): Promise<void> {
  const res = await fetch(apiUrl('/api/commands/open'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commandType, ...target }),
  });
  if (!res.ok) throw new Error('Command execution failed');
}
