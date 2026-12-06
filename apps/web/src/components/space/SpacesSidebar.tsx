'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FolderOpen, Plus } from 'lucide-react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { unreadKind } from '@/lib/agent-status';
import { sortForSidebar } from '@/lib/sidebar-order';
import { cn } from '@/lib/utils';
import { AGENT_TABS } from '@/components/agent-tabs';
import { STATUS_STYLES } from '@/components/planner/TaskCard';
import {
  AGENT_STATE,
  IDLE_STATE,
  UNREAD_MARKER,
  agentState,
} from '@/components/task-detail/ActiveTasksSidebar';
import { SwipeToRemove } from '@/components/task-detail/SwipeToRemove';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { shortenPath } from './space-ui';

/** エージェントごとのタブ数（例: Claude ×2, Codex） */
function AgentCounts({ space }: { space: Space }) {
  const counts = AGENT_TABS.map((meta) => ({
    meta,
    count: space.tabs.filter((tab) => tab.mode === meta.agent).length,
  })).filter(({ count }) => count > 0);
  const files = space.tabs.filter((tab) => tab.mode === 'file').length;
  if (counts.length === 0 && files === 0) return null;
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      {counts.map(({ meta, count }) => (
        <span key={meta.agent} className="flex items-center gap-0.5" title={meta.label}>
          <meta.Icon className="size-3" />
          {count > 1 && <span className="tabular-nums">×{count}</span>}
        </span>
      ))}
      {files > 0 && (
        <span className="tabular-nums">
          {files} file{files > 1 ? 's' : ''}
        </span>
      )}
    </span>
  );
}

/**
 * /spaces 左の Space 一覧。全 Space を
 * 許可待ち → 実行中 → 未読エラー → 未読成功 → 既読（同じグループ内は更新が新しい順）に並べる。
 * 左スワイプは Space の削除（ディレクトリは残る）
 */
export function SpacesSidebar({
  spaces,
  currentSpaceId,
  onNew,
  onDelete,
}: {
  spaces: Space[];
  currentSpaceId?: string;
  onNew: () => void;
  onDelete: (space: Space) => void;
}) {
  const router = useRouter();
  const rows = useMemo(() => sortForSidebar(spaces, currentSpaceId), [spaces, currentSpaceId]);
  const [openId, setOpenId] = useState<string | null>(null);

  const renderRow = (space: Space) => {
    const isCurrent = space.id === currentSpaceId;
    const agent = agentState(space.tabs);
    const { icon: Icon, className, label } = agent ? AGENT_STATE[agent] : IDLE_STATE;
    let marker = unreadKind(space);
    if (isCurrent && marker !== 'waiting') marker = null;

    return (
      <li key={space.id}>
        <SwipeToRemove
          action="delete"
          open={openId === space.id}
          onOpenChange={(open) =>
            setOpenId((prev) => (open ? space.id : prev === space.id ? null : prev))
          }
          onRemove={() => {
            setOpenId(null);
            onDelete(space);
          }}
        >
          {marker && (
            <span
              role="img"
              aria-label={UNREAD_MARKER[marker].label}
              title={UNREAD_MARKER[marker].label}
              className={cn(
                'absolute left-0 top-1.5 bottom-1.5 z-10 w-[3px] rounded-r-[3px]',
                UNREAD_MARKER[marker].className
              )}
            />
          )}
          <button
            type="button"
            onClick={() => router.replace(`/spaces/${space.id}`)}
            aria-current={isCurrent ? 'page' : undefined}
            className={cn(
              'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent',
              isCurrent && 'bg-accent'
            )}
          >
            <span role="img" aria-label={label} title={label} className="mt-0.5 shrink-0">
              <Icon className={cn('size-3.5', className)} />
            </span>
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block truncate text-sm text-foreground" title={space.title}>
                {space.title}
              </span>
              <span
                className="block truncate font-mono text-xs text-muted-foreground"
                title={space.path}
              >
                {shortenPath(space.path)}
              </span>
              <span className="flex items-center gap-2 text-[0.65rem]">
                <span className={cn('rounded px-1.5 py-0.5', STATUS_STYLES[space.status])}>
                  {space.status}
                </span>
                <AgentCounts space={space} />
              </span>
            </span>
          </button>
        </SwipeToRemove>
      </li>
    );
  };

  return (
    <aside className="hidden md:flex w-72 shrink-0 flex-col border-r border-border bg-background dark:bg-card">
      {/* 詳細ページのヘッダー（p-4 + h-8 の行 + border）と高さを揃える */}
      <div className="flex h-8 shrink-0 box-content items-center gap-2 border-b border-border bg-card p-4">
        <span className="text-sm font-medium text-foreground">Spaces</span>
        <Badge variant="secondary">{rows.length}</Badge>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto text-muted-foreground hover:text-foreground"
          aria-label="New Space"
          title="New Space"
          onClick={onNew}
        >
          <Plus />
        </Button>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 p-6 text-center text-xs text-muted-foreground">
          <FolderOpen className="size-6" />
          No spaces
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-2 py-2">
          <ul className="space-y-0.5">{rows.map(renderRow)}</ul>
        </div>
      )}
    </aside>
  );
}
