'use client';

import { FolderOpen, Plus } from 'lucide-react';
import { BoardSpacesSwitch } from '@/components/BoardSpacesSwitch';
import { useSpaces } from '@/components/space/SpacesContext';
import { UpdateIndicator } from '@/components/UpdateIndicator';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

/** Space 未選択時の画面（Space 削除後の遷移先） */
export default function SpacesIndexPage() {
  useDocumentTitle('Spaces');
  const { spaces, hasLoaded, openNewSpace, attentionCount } = useSpaces();

  return (
    <div className="h-screen flex flex-col bg-background">
      <div className="sticky top-0 z-50 p-4 border-b border-border bg-card">
        <div className="flex h-8 items-center justify-between">
          <BoardSpacesSwitch current="spaces" attentionCount={attentionCount} />
          <UpdateIndicator />
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
        <FolderOpen className="size-10 text-muted-foreground" />
        {hasLoaded && spaces.length > 0 && (
          <div className="hidden md:block space-y-1">
            <p className="font-medium text-foreground">Select a space</p>
            <p className="text-sm text-muted-foreground">
              Choose a space from the sidebar, or create a new one.
            </p>
          </div>
        )}
        {hasLoaded && spaces.length === 0 && (
          <div className="space-y-1">
            <p className="font-medium text-foreground">No spaces yet</p>
            <p className="text-sm text-muted-foreground">
              Run agents in any directory, even outside git.
            </p>
          </div>
        )}
        <Button onClick={openNewSpace}>
          <Plus />
          New Space
        </Button>
      </div>
    </div>
  );
}
