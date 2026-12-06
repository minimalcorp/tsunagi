'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Code2,
  Ellipsis,
  FolderInput,
  FolderPlus,
  FolderX,
  GitBranch,
  Pencil,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { subscribeOpenTab } from '@/lib/notifications/open-tab';
import { cn } from '@/lib/utils';
import { BoardSpacesSwitch } from '@/components/BoardSpacesSwitch';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { TerminalPanel } from '@/components/TerminalPanel';
import type { AgentStatus } from '@/components/TerminalView';
import { UpdateIndicator } from '@/components/UpdateIndicator';
import { STATUS_STYLES } from '@/components/planner/TaskCard';
import { ChangePathDialog, EditSpaceDialog, SPACE_STATUSES } from '@/components/space/SpaceDialogs';
import { useSpaces } from '@/components/space/SpacesContext';
import { ChildSpacesButton, SpacePathBreadcrumb } from '@/components/space/SpaceNesting';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useSpaceEvents } from '@/hooks/useLiveSpaces';
import { openExternally, useOwnerTabs } from '@/hooks/useOwnerTabs';
import { useToast } from '@/hooks/useToast';

type Detail =
  | { state: 'loading' }
  | { state: 'not-found' }
  | { state: 'ready'; space: Space; directoryExists: boolean; branch?: string };

interface SpaceDetailPageProps {
  params: Promise<{ id: string }>;
  /** tab: 開くタブ（通知のクリックなど） */
  searchParams: Promise<{ tab?: string | string[] }>;
}

export default function SpaceDetailPage({ params, searchParams }: SpaceDetailPageProps) {
  const { id } = use(params);
  const { tab: tabParam } = use(searchParams);
  const requestedTabId = typeof tabParam === 'string' ? tabParam : undefined;
  const router = useRouter();
  const toast = useToast();
  const { spaces, requestDelete, attentionCount } = useSpaces();
  const [detail, setDetail] = useState<Detail>({ state: 'loading' });
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isChangePathOpen, setIsChangePathOpen] = useState(false);
  const {
    tabs,
    activeTabId,
    setActiveTabId,
    replaceTabs,
    handleTabCreate,
    handleFileNavigate,
    handleTabDelete,
    handleTabRename,
  } = useOwnerTabs({ kind: 'space', id });

  const space = detail.state === 'ready' ? detail.space : null;
  useDocumentTitle(space?.title);

  // 「詳細を開いた = 実行結果を確認した」とみなし、全タブを既読にする
  const markAsRead = useCallback(() => {
    fetch(apiUrl(`/api/spaces/${id}/read`), { method: 'POST' }).catch(() => {
      // 既読化の失敗は操作を妨げない（次に開いた時に再試行される）
    });
  }, [id]);

  /** Space とディレクトリの状態を取り直す（tabs も置き換えるか） */
  const load = useCallback(
    async (withTabs: boolean) => {
      try {
        const res = await fetch(apiUrl(`/api/spaces/${id}`));
        if (res.status === 404) {
          setDetail({ state: 'not-found' });
          return;
        }
        if (!res.ok) throw new Error(res.statusText);
        const { data } = await res.json();
        setDetail({
          state: 'ready',
          space: data.space,
          directoryExists: data.directoryExists,
          branch: data.git?.branch,
        });
        if (withTabs) {
          const loadedTabs: Space['tabs'] = data.space.tabs ?? [];
          replaceTabs(loadedTabs);
          // URL（?tab=、通知のクリック）でタブが指定されていれば、それを選ぶ
          if (requestedTabId && loadedTabs.some((t) => t.tab_id === requestedTabId)) {
            setActiveTabId(requestedTabId);
          }
        }
      } catch (error) {
        console.error('Failed to load space:', error);
        setDetail({ state: 'not-found' });
      }
    },
    [id, replaceTabs, requestedTabId, setActiveTabId]
  );

  // 通知のクリック: この Space を開いたままなら、URL を変えずにタブだけ切り替える。
  // 通知の後に閉じたタブなら、今のタブのままにする
  useEffect(
    () =>
      subscribeOpenTab('space', id, (tabId) => {
        if (tabs.some((t) => t.tab_id === tabId)) setActiveTabId(tabId);
      }),
    [id, tabs, setActiveTabId]
  );

  useEffect(() => {
    setDetail({ state: 'loading' });
    void load(true).then(markAsRead);
  }, [load, markAsRead]);

  useSpaceEvents({
    // パス変更・ディレクトリの作り直しもここで届くため、ディレクトリの状態ごと取り直す
    onSpaceUpdated: (updated) => {
      if (updated.id === id) void load(false);
    },
    onSpaceTabsChanged: (changed) => {
      if (changed.id === id) replaceTabs(changed.tabs ?? []);
    },
    onSpaceDeleted: (spaceId) => {
      if (spaceId !== id) return;
      toast.info('Space deleted', space?.title);
      router.replace('/spaces');
    },
  });

  const handleAgentStatusChange = useCallback(
    (_tabId: string, agent: AgentStatus) => {
      if (agent === 'success' || agent === 'failure' || agent === 'error') markAsRead();
    },
    [markAsRead]
  );

  const saveSpace = async (updates: Partial<Pick<Space, 'title' | 'description' | 'status'>>) => {
    try {
      const res = await fetch(apiUrl(`/api/spaces/${id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      setDetail((prev) => (prev.state === 'ready' ? { ...prev, space: body.data.space } : prev));
      return true;
    } catch (error) {
      toast.error(
        undefined,
        'Space を更新できませんでした',
        error instanceof Error ? error.message : undefined
      );
      return false;
    }
  };

  const recreateDirectory = async () => {
    try {
      const res = await fetch(apiUrl(`/api/spaces/${id}/recreate-directory`), { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      await load(false);
    } catch (error) {
      toast.error(
        undefined,
        'ディレクトリを作成できませんでした',
        error instanceof Error ? error.message : undefined
      );
    }
  };

  const openWith = async (commandType: 'terminal' | 'vscode') => {
    const label = commandType === 'terminal' ? 'terminal' : 'VS Code';
    try {
      await openExternally(commandType, { spaceId: id });
    } catch (error) {
      toast.error(
        undefined,
        `Failed to open ${label}`,
        error instanceof Error ? error.message : undefined
      );
    }
  };

  if (detail.state === 'loading') {
    return (
      <div className="h-screen flex items-center justify-center bg-background">
        <LoadingSpinner size="lg" message="Loading space..." />
      </div>
    );
  }

  if (detail.state === 'not-found' || !space) {
    return (
      <div className="h-screen flex items-center justify-center bg-background">
        <div className="text-center text-foreground">Space not found</div>
      </div>
    );
  }

  const { directoryExists, branch } = detail;
  // 実行中の判定にはタブの status がリアルタイムに反映されている一覧側の Space を使う
  const deleteThis = () =>
    requestDelete(spaces.find((s) => s.id === space.id) ?? { ...space, tabs });

  return (
    <div className="h-screen flex flex-col bg-background">
      <div className="sticky top-0 z-50 p-4 border-b border-border bg-card">
        <div className="flex h-8 items-center gap-3">
          <BoardSpacesSwitch current="spaces" attentionCount={attentionCount} />

          <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
            <div className="min-w-0 text-center">
              <h1 className="truncate text-base font-semibold leading-tight text-foreground">
                {space.title}
              </h1>
              <div className="flex items-center justify-center gap-1.5 font-mono text-xs text-muted-foreground">
                {/* 親の Space になっているディレクトリはリンク。子は件数ボタンから */}
                <SpacePathBreadcrumb space={space} spaces={spaces} />
                {branch && (
                  <span className="inline-flex shrink-0 items-center gap-0.5">
                    <GitBranch className="size-3" />
                    {branch}
                  </span>
                )}
                <ChildSpacesButton space={space} spaces={spaces} />
              </div>
            </div>
            <select
              aria-label="Status"
              value={space.status}
              onChange={(e) => void saveSpace({ status: e.target.value as Space['status'] })}
              // chevron は globals.css の select（レイヤー外）が描くため、Tailwind の utility では
              // 上書きできない。小さいバッジに合わせてインラインで縮めて右端に寄せる
              style={{ backgroundSize: '0.875rem', backgroundPosition: 'right 0.25rem center' }}
              className={cn(
                'h-6 shrink-0 cursor-pointer rounded pl-1.5 pr-5 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                STATUS_STYLES[space.status]
              )}
            >
              {SPACE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1">
            <UpdateIndicator />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    className="text-primary hover:bg-primary/10 hover:text-foreground"
                    title="Space menu"
                  />
                }
              >
                <Ellipsis className="w-5 h-5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setIsEditOpen(true)}>
                  <Pencil className="w-4 h-4" />
                  Detail / Edit
                </DropdownMenuItem>
                {directoryExists && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => void openWith('terminal')}>
                      <Terminal className="w-4 h-4" />
                      Open Terminal
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void openWith('vscode')}>
                      <Code2 className="w-4 h-4" />
                      Open VS Code
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={deleteThis}
                >
                  <Trash2 className="w-4 h-4" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <div className="flex-1 flex flex-col min-h-0">
        <div className="bg-background dark:bg-card flex flex-col flex-1 min-h-0">
          {directoryExists ? (
            <TerminalPanel
              owner={{ kind: 'space', id: space.id, cwd: space.path }}
              tabs={tabs}
              activeTabId={activeTabId}
              onTabChange={setActiveTabId}
              onTabCreate={handleTabCreate}
              onTabDelete={handleTabDelete}
              onTabRename={handleTabRename}
              onFileNavigate={handleFileNavigate}
              onAgentStatusChange={handleAgentStatusChange}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
              <FolderX className="size-10 text-muted-foreground" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">Directory not found</p>
                <p className="break-all font-mono text-sm text-muted-foreground">{space.path}</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => void recreateDirectory()}>
                  <FolderPlus />
                  Recreate empty directory
                </Button>
                <Button variant="outline" onClick={() => setIsChangePathOpen(true)}>
                  <FolderInput />
                  Change path…
                </Button>
                <Button variant="destructive" onClick={deleteThis}>
                  <Trash2 />
                  Delete Space
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <EditSpaceDialog
        space={space}
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        onSave={saveSpace}
      />
      <ChangePathDialog
        space={space}
        open={isChangePathOpen}
        onOpenChange={setIsChangePathOpen}
        onChanged={() => void load(false)}
        onOpenSpace={(spaceId) => router.push(`/spaces/${spaceId}`)}
      />
    </div>
  );
}
