'use client';

import { useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { NotificationOnboardingDialog } from '@/components/notifications/NotificationOnboardingDialog';
import { spacesNeedingAttention } from '@/components/SectionSwitch';
import { NewSpaceDialog } from '@/components/space/NewSpaceDialog';
import { SpacesContext } from '@/components/space/SpacesContext';
import { SpacesSidebar } from '@/components/space/SpacesSidebar';
import { useDeleteSpace } from '@/components/space/useDeleteSpace';
import { useLiveSpaces } from '@/hooks/useLiveSpaces';

/**
 * Space のページ共通のレイアウト（左: Space 一覧 / 右: 作業領域）。
 * サイドバー・作成ダイアログ・削除確認を layout に置き、Space 間の遷移で作り直さない
 */
export default function SpacesLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { id } = useParams<{ id?: string }>();
  const { spaces, hasLoaded } = useLiveSpaces();
  const [isNewOpen, setIsNewOpen] = useState(false);
  // 削除後の遷移は詳細ページが space:deleted で行う（別の画面からの削除と同じ経路）
  const { requestDelete, dialog: deleteDialog } = useDeleteSpace();

  const value = useMemo(
    () => ({
      spaces,
      hasLoaded,
      openNewSpace: () => setIsNewOpen(true),
      requestDelete,
      attentionCount: spacesNeedingAttention(spaces),
    }),
    [spaces, hasLoaded, requestDelete]
  );

  return (
    <SpacesContext.Provider value={value}>
      <div className="h-screen flex bg-background">
        <SpacesSidebar
          spaces={spaces}
          currentSpaceId={id}
          onNew={() => setIsNewOpen(true)}
          onDelete={requestDelete}
        />
        <div className="flex-1 min-w-0">{children}</div>
      </div>
      <NewSpaceDialog
        open={isNewOpen}
        onOpenChange={setIsNewOpen}
        onCreated={(space) => router.push(`/spaces/${space.id}`)}
        onOpenSpace={(spaceId) => router.push(`/spaces/${spaceId}`)}
      />
      {deleteDialog}
      {/* Space を作ったら、通知の案内（任意・1 回だけ）。通知するのは Space だけのため、ここで出す */}
      {spaces.length > 0 && !isNewOpen && <NotificationOnboardingDialog />}
    </SpacesContext.Provider>
  );
}
