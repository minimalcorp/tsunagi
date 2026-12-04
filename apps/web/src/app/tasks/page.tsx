'use client';

import Link from 'next/link';
import { ArrowLeft, List } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { BackToBoardLink } from '@/components/task-detail/BackToBoardLink';
import { UpdateIndicator } from '@/components/UpdateIndicator';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useSidebarTaskList } from '@/hooks/useSidebarTaskList';
import { cn } from '@/lib/utils';

/**
 * タスク未選択時の画面（タスク削除後の遷移先）。
 * サイドバーは layout が描画し、ここは右側の空状態のみを出す。
 */
export default function TasksIndexPage() {
  useDocumentTitle('Tasks');
  const hasSidebarTasks = useSidebarTaskList().state.shown.length > 0;

  return (
    <div className="h-screen flex flex-col bg-background">
      {/* タスク詳細ページのヘッダーと高さを揃える */}
      <div className="sticky top-0 z-50 p-4 border-b border-border bg-card">
        <div className="flex items-center justify-between">
          <BackToBoardLink />
          <UpdateIndicator />
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
        <List className="size-10 text-muted-foreground" />

        {hasSidebarTasks && (
          <div className="hidden md:block space-y-1">
            <p className="font-medium text-foreground">Select a task</p>
            <p className="text-sm text-muted-foreground">
              Choose a task from the sidebar to open it.
            </p>
          </div>
        )}

        {/* サイドバーが空、またはモバイル（サイドバー非表示）ではボードへ戻る導線を出す */}
        <div className={cn('flex flex-col items-center gap-4', hasSidebarTasks && 'md:hidden')}>
          <div className="space-y-1">
            <p className="font-medium text-foreground">
              <span className="md:hidden">No task selected</span>
              <span className="hidden md:inline">No tasks in the list</span>
            </p>
            <p className="text-sm text-muted-foreground">Open a task from the board.</p>
          </div>
          <Link href="/" className={buttonVariants()}>
            <ArrowLeft className="w-4 h-4" />
            Back to Board
          </Link>
        </div>
      </div>
    </div>
  );
}
