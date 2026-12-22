'use client';

import { useCallback, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ChevronRight,
  Folder,
  FolderX,
  Loader2,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { Space, SpaceDeleteCheck, SpaceDirectoryCheck } from '@minimalcorp/tsunagi-shared';
import { relativeFrom } from '@/lib/space-nesting';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { DialogClose } from '@/components/ui/dialog-primitives';
import { errorMessage, requestData } from '@/components/settings/settings-ui';
import { busyMessage, shortenPath } from './space-ui';

type Scope = 'space' | 'directory';

const BLOCKED_REASON: Record<NonNullable<SpaceDirectoryCheck['blocked']>, string> = {
  missing: 'ディレクトリが見つからないため選べません。',
  moved: 'ディレクトリが作成時と別の場所を指しているため選べません。',
  protected: 'ホームディレクトリまたは tsunagi のデータを含むため選べません。',
};

/** 削除すると失われる git の変更（無ければ null） */
function lossMessage(git: SpaceDirectoryCheck['git']): string | null {
  const parts = [
    git && git.uncommitted > 0 && `コミットしていない変更が ${git.uncommitted} 件`,
    git && git.unpushed > 0 && `push していないコミットが ${git.unpushed} 件`,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join('、')}あります。削除すると失われます。` : null;
}

function ScopeOption({
  icon: Icon,
  title,
  checked,
  disabled = false,
  destructive = false,
  onSelect,
  children,
}: {
  icon: LucideIcon;
  title: string;
  checked: boolean;
  disabled?: boolean;
  destructive?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex items-start gap-2.5 rounded-md border border-border p-3',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer bg-card',
        checked &&
          (destructive ? 'border-destructive bg-destructive/5' : 'border-primary bg-primary/5')
      )}
    >
      <input
        type="radio"
        name="delete-scope"
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className={cn(
          'mt-0.5 size-4 shrink-0',
          destructive ? 'accent-destructive' : 'accent-primary'
        )}
      />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span
          className={cn(
            'flex items-center gap-1.5 text-sm font-medium',
            disabled
              ? 'text-muted-foreground'
              : destructive && checked
                ? 'text-destructive'
                : 'text-foreground'
          )}
        >
          <Icon className="size-4 shrink-0" />
          {title}
        </span>
        <span className="block break-words text-xs text-muted-foreground">{children}</span>
      </span>
    </label>
  );
}

/** 削除する範囲（Space だけ / ディレクトリごと）を選ぶ */
function ChooseScope({
  space,
  directory,
  isDeleting,
  onDelete,
}: {
  space: Space;
  directory: SpaceDirectoryCheck;
  isDeleting: boolean;
  onDelete: (scope: Scope) => void;
}) {
  const [scope, setScope] = useState<Scope>('space');
  const path = <span className="font-mono">{shortenPath(space.path)}</span>;
  const loss = lossMessage(directory.git);

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold leading-none text-foreground">Delete Space</h2>
      <p className="text-sm text-foreground">
        「{space.title}」を削除しますか？タブと編集履歴は削除されます。
      </p>
      <fieldset disabled={isDeleting} className="space-y-2">
        <legend className="sr-only">削除する範囲</legend>
        <ScopeOption
          icon={Folder}
          title="Space だけ削除"
          checked={scope === 'space'}
          onSelect={() => setScope('space')}
        >
          {directory.blocked === 'missing' ? (
            'tsunagi の一覧から削除します。'
          ) : (
            <>{path} とその中のファイルは残ります。</>
          )}
        </ScopeOption>
        <ScopeOption
          icon={FolderX}
          title="ディレクトリごと削除"
          destructive
          checked={scope === 'directory'}
          disabled={directory.blocked !== undefined}
          onSelect={() => setScope('directory')}
        >
          {directory.blocked ? (
            BLOCKED_REASON[directory.blocked]
          ) : (
            <>{path} の中のファイルもすべて消えます。元に戻せません。</>
          )}
        </ScopeOption>
      </fieldset>
      {scope === 'directory' && loss && (
        <p role="status" className="flex items-start gap-2 text-xs text-warning">
          <TriangleAlert className="size-4 shrink-0" />
          {loss}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose
          disabled={isDeleting}
          render={<Button variant="outline" className="cursor-pointer" />}
        >
          Cancel
        </DialogClose>
        {scope === 'space' ? (
          <Button
            variant="destructive"
            className="cursor-pointer"
            disabled={isDeleting}
            onClick={() => onDelete('space')}
          >
            {isDeleting && <Loader2 className="animate-spin" />}
            Delete
          </Button>
        ) : (
          <Button
            className="cursor-pointer bg-destructive text-white hover:bg-destructive/90 dark:text-background"
            disabled={isDeleting}
            onClick={() => onDelete('directory')}
          >
            {isDeleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
            Delete with Directory
          </Button>
        )}
      </div>
    </div>
  );
}

/** 中に別の Space があるため削除できないことの案内（行を押すとその Space を開く） */
function ChildSpacesNotice({
  space,
  childSpaces,
  onNavigate,
}: {
  space: Space;
  childSpaces: SpaceDeleteCheck['childSpaces'];
  onNavigate: () => void;
}) {
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold leading-none text-foreground">Space を削除できません</h2>
      <p className="text-sm text-foreground">
        「{space.title}」の中に別の Space が {childSpaces.length}{' '}
        件あるため、削除できません。先に次の Space を削除してください。
      </p>
      <ul className="max-h-60 overflow-y-auto rounded-md border border-border bg-card py-1">
        {childSpaces.map((child) => (
          <li key={child.id}>
            <Link
              href={`/spaces/${child.id}`}
              onClick={onNavigate}
              className="flex items-center gap-2.5 px-3 py-1.5 transition-colors hover:bg-accent"
            >
              <Folder className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{child.title}</span>
                <span
                  className="block truncate font-mono text-xs text-muted-foreground"
                  title={child.path}
                >
                  {relativeFrom(space.path, child.path)}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex justify-end pt-2">
        <DialogClose render={<Button variant="outline" className="cursor-pointer" />}>
          Close
        </DialogClose>
      </div>
    </div>
  );
}

/**
 * Space の削除（スワイプ・メニュー・Directory not found 共通）。判定はサーバーで行い、削除時にも確かめる。
 * - agent が実行中・許可待ちなら、モーダルを出さずに toast で知らせる
 * - 中に別の Space があれば、その一覧を出して削除できないことを案内する
 * - それ以外は、削除する範囲（Space だけ / ディレクトリごと）を毎回選ぶ
 */
export function useDeleteSpace() {
  const toast = useToast();
  const [target, setTarget] = useState<{ space: Space; check: SpaceDeleteCheck } | null>(null);
  // 閉じるアニメーション中も中身を残すため、target とは別に持つ
  const [isOpen, setIsOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  /**
   * 削除を要求する。実行中かどうかはサーバーに聞く（PTY が生きているタブだけを実行中とみなす。
   * 画面の status は再起動前の値が残っていることがあるため使わない）
   */
  const requestDelete = useCallback(
    async (space: Space) => {
      try {
        const check = await requestData<SpaceDeleteCheck>(`/api/spaces/${space.id}/delete-check`);
        if (check.busyTabs.length > 0) {
          const tabs = check.busyTabs.map((tab) => ({
            mode: tab.mode,
            name: tab.name ?? undefined,
            autoName: tab.autoName ?? undefined,
          }));
          toast.error(undefined, 'Space を削除できません', busyMessage(space.title, tabs));
          return;
        }
        setTarget({ space, check });
        setIsOpen(true);
      } catch (error) {
        toast.error(undefined, 'Space を削除できませんでした', errorMessage(error));
      }
    },
    [toast]
  );

  const runDelete = async (space: Space, scope: Scope) => {
    setIsDeleting(true);
    try {
      const query = scope === 'directory' ? '?directory=true' : '';
      await requestData(`/api/spaces/${space.id}${query}`, { method: 'DELETE' });
      const path = shortenPath(space.path);
      toast.success(
        undefined,
        'Space を削除しました',
        scope === 'directory' ? `${path} も削除しました` : `${path} は残っています`
      );
    } catch (error) {
      toast.error(undefined, 'Space を削除できませんでした', errorMessage(error));
    } finally {
      setIsDeleting(false);
      setIsOpen(false);
    }
  };

  const dialog = (
    <Dialog
      open={isOpen}
      onOpenChange={(details) => !details.open && !isDeleting && setIsOpen(false)}
      maxWidth="md"
      showCloseButton={false}
    >
      {target &&
        (target.check.childSpaces.length > 0 ? (
          <ChildSpacesNotice
            space={target.space}
            childSpaces={target.check.childSpaces}
            onNavigate={() => setIsOpen(false)}
          />
        ) : (
          <ChooseScope
            space={target.space}
            directory={target.check.directory}
            isDeleting={isDeleting}
            onDelete={(scope) => void runDelete(target.space, scope)}
          />
        ))}
    </Dialog>
  );

  return { requestDelete, dialog };
}
