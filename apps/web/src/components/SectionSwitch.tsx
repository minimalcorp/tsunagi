'use client';

import { createContext, useContext } from 'react';
import Link from 'next/link';
import { Building2, FolderOpen, LayoutGrid, List, SquareCheck } from 'lucide-react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { hasUnreadResult } from '@/lib/agent-status';
import { useLastTasksView, useRememberTasksView } from '@/hooks/useLastTasksView';
import { useOrgs } from '@/hooks/useOrgs';
import { cn } from '@/lib/utils';

/** 未確認の結果か許可待ちのある Space の数（Spaces のバッジ） */
export function spacesNeedingAttention(spaces: Pick<Space, 'tabs'>[]): number {
  return spaces.filter((space) => hasUnreadResult(space)).length;
}

/** 自前で Space を購読しない画面（/tasks 配下）へ、layout から Spaces のバッジ数を渡す */
export const SpacesAttentionContext = createContext(0);

/** 'orgs' = /orgs 配下, 'board' = /（Task Board）, 'list' = /tasks 配下（Task List）, 'spaces' = /spaces 配下 */
export type SectionView = 'orgs' | 'board' | 'list' | 'spaces';

const TASKS_HREF = { board: '/', list: '/tasks' } as const;

const item = (active: boolean) =>
  cn(
    'inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors active:scale-95',
    active
      ? 'bg-background text-foreground shadow-xs'
      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
  );

function CountBadge({ count, label }: { count: number; label: string }) {
  if (count === 0) return null;
  return (
    <span
      className="min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] leading-4 tabular-nums text-primary-foreground"
      aria-label={label}
    >
      {count}
    </span>
  );
}

/**
 * ヘッダーの切り替え。場所（Orgs | Tasks | Spaces）と、Tasks の表示手段（Board | List）を分けて出す。
 * Orgs・Spaces は List のみのため表示手段の切り替えは出さない
 */
export function SectionSwitch({
  current,
  attentionCount,
}: {
  current: SectionView;
  attentionCount?: number;
}) {
  const contextAttentionCount = useContext(SpacesAttentionContext);
  const badgeCount = attentionCount ?? contextAttentionCount;
  const tasksView = current === 'board' || current === 'list' ? current : undefined;
  const isTasks = tasksView !== undefined;
  const isSpaces = current === 'spaces';
  const isOrgs = current === 'orgs';
  const { orgs } = useOrgs();
  const waitingCount = orgs.reduce((sum, org) => sum + org.waiting, 0);
  useRememberTasksView(tasksView);
  const lastTasksView = useLastTasksView();

  return (
    <div className="flex shrink-0 items-center gap-2">
      <nav
        className="inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5"
        aria-label="Section"
      >
        <Link
          href="/orgs"
          className={item(isOrgs)}
          aria-current={isOrgs ? 'page' : undefined}
          title="Orgs"
        >
          <Building2 className="size-3.5" />
          <span className="hidden sm:inline">Orgs</span>
          <CountBadge count={waitingCount} label={`${waitingCount} sessions are waiting`} />
        </Link>
        <Link
          href={TASKS_HREF[tasksView ?? lastTasksView]}
          className={item(isTasks)}
          aria-current={isTasks ? 'page' : undefined}
          title="Tasks"
        >
          <SquareCheck className="size-3.5" />
          <span className="hidden sm:inline">Tasks</span>
        </Link>
        <Link
          href="/spaces"
          className={item(isSpaces)}
          aria-current={isSpaces ? 'page' : undefined}
          title="Spaces"
        >
          <FolderOpen className="size-3.5" />
          <span className="hidden sm:inline">Spaces</span>
          <CountBadge count={badgeCount} label={`${badgeCount} spaces need attention`} />
        </Link>
      </nav>

      {isTasks && (
        <nav
          className="inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5"
          aria-label="View"
        >
          <Link
            href={TASKS_HREF.board}
            className={cn(item(current === 'board'), 'w-8 justify-center px-0')}
            aria-current={current === 'board' ? 'page' : undefined}
            aria-label="Board"
            title="Board"
          >
            <LayoutGrid className="size-3.5" />
          </Link>
          <Link
            href={TASKS_HREF.list}
            className={cn(item(current === 'list'), 'w-8 justify-center px-0')}
            aria-current={current === 'list' ? 'page' : undefined}
            aria-label="List"
            title="List"
          >
            <List className="size-3.5" />
          </Link>
        </nav>
      )}
    </div>
  );
}
