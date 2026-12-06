'use client';

import Link from 'next/link';
import { FolderOpen, LayoutGrid } from 'lucide-react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { hasUnreadResult } from '@/lib/agent-status';
import { cn } from '@/lib/utils';

/** 未確認の結果か許可待ちのある Space の数（Spaces タブのバッジ） */
export function spacesNeedingAttention(spaces: Pick<Space, 'tabs'>[]): number {
  return spaces.filter((space) => hasUnreadResult(space)).length;
}

/** ヘッダーの Board（/）/ Spaces（/spaces）切り替え */
export function BoardSpacesSwitch({
  current,
  attentionCount = 0,
}: {
  current: 'board' | 'spaces';
  attentionCount?: number;
}) {
  const item = (active: boolean) =>
    cn(
      'inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors active:scale-95',
      active
        ? 'bg-background text-foreground shadow-xs'
        : 'text-muted-foreground hover:bg-accent hover:text-foreground'
    );
  return (
    <nav className="inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5" aria-label="Views">
      <Link
        href="/"
        className={item(current === 'board')}
        aria-current={current === 'board' ? 'page' : undefined}
      >
        <LayoutGrid className="size-3.5" />
        Board
      </Link>
      <Link
        href="/spaces"
        className={item(current === 'spaces')}
        aria-current={current === 'spaces' ? 'page' : undefined}
      >
        <FolderOpen className="size-3.5" />
        Spaces
        {attentionCount > 0 && (
          <span
            className="min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] leading-4 tabular-nums text-primary-foreground"
            aria-label={`${attentionCount} spaces need attention`}
          >
            {attentionCount}
          </span>
        )}
      </Link>
    </nav>
  );
}
