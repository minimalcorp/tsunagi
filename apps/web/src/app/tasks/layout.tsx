'use client';

import { useParams } from 'next/navigation';
import { SpacesAttentionContext, spacesNeedingAttention } from '@/components/SectionSwitch';
import { ActiveTasksSidebar } from '@/components/task-detail/ActiveTasksSidebar';
import { useLiveSpaces } from '@/hooks/useLiveSpaces';

/**
 * タスク詳細ページ共通のレイアウト。
 * サイドバーを layout に置くことで、タスク間の遷移でも購読・一覧を作り直さない。
 */
export default function TasksLayout({ children }: { children: React.ReactNode }) {
  // /tasks（未選択）では id がない
  const { id } = useParams<{ id?: string }>();
  // ヘッダーの Spaces のバッジ（タスク間の遷移で購読を作り直さないよう layout で持つ）
  const { spaces } = useLiveSpaces();

  return (
    <SpacesAttentionContext.Provider value={spacesNeedingAttention(spaces)}>
      <div className="h-screen flex bg-background">
        <ActiveTasksSidebar currentTaskId={id} />
        <div className="flex-1 min-w-0">{children}</div>
      </div>
    </SpacesAttentionContext.Provider>
  );
}
