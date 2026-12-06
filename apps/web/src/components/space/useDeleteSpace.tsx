'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Space, SpaceSettings, Tab } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { DialogClose } from '@/components/ui/dialog-primitives';
import { putJson, requestData } from '@/components/settings/settings-ui';
import { busyMessage, shortenPath } from './space-ui';

const SETTINGS_PATH = '/api/settings/spaces';

/**
 * Space の削除（スワイプ・メニュー・Directory not found 共通）。
 * - agent が実行中・許可待ちなら確認を出さずに拒否して toast で知らせる（判定はサーバー。削除時も 409 で拒否する）
 * - 「次回から確認しない」を選んでいれば確認なしで削除する（設定はサーバーに保存）
 * ディレクトリは残る
 */
export function useDeleteSpace(options: { onDeleted?: (space: Space) => void } = {}) {
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState(true);
  const [target, setTarget] = useState<Space | null>(null);
  const [skipNextTime, setSkipNextTime] = useState(false);
  const { onDeleted } = options;

  useEffect(() => {
    requestData<SpaceSettings>(SETTINGS_PATH)
      .then((settings) => setConfirmDelete(settings.confirmDelete))
      .catch(() => {
        // 取得できなければ確認を出す（安全側）
      });
  }, []);

  const refuse = useCallback(
    (title: string, tabs: Parameters<typeof busyMessage>[1]) =>
      toast.error(undefined, 'Space を削除できません', busyMessage(title, tabs)),
    [toast]
  );

  const runDelete = useCallback(
    async (space: Space) => {
      try {
        const res = await fetch(apiUrl(`/api/spaces/${space.id}`), { method: 'DELETE' });
        const body = await res.json().catch(() => ({}));
        if (res.status === 409 && body.code === 'AGENT_RUNNING') {
          const labels = (body.busyTabs ?? []) as { label: string }[];
          toast.error(
            undefined,
            'Space を削除できません',
            `「${space.title}」で実行中の agent があります${
              labels.length > 0 ? `（${labels.map((t) => t.label).join(', ')}）` : ''
            }。停止してから削除してください。`
          );
          return;
        }
        if (!res.ok) throw new Error(body.error ?? res.statusText);
        toast.success(
          undefined,
          'Space を削除しました',
          `${shortenPath(space.path)} は残っています`
        );
        onDeleted?.(space);
      } catch (error) {
        toast.error(
          undefined,
          'Space を削除できませんでした',
          error instanceof Error ? error.message : undefined
        );
      }
    },
    [toast, onDeleted]
  );

  /**
   * 削除を要求する（確認・拒否の判断をしてから削除する）。
   * 実行中かどうかはサーバーに聞く（PTY が生きているタブだけを実行中とみなす。画面の status は
   * 再起動前の値が残っていることがあるため使わない）
   */
  const requestDelete = useCallback(
    async (space: Space) => {
      try {
        const { busyTabs } = await requestData<{
          busyTabs: Pick<Tab, 'mode' | 'name' | 'autoName'>[];
        }>(`/api/spaces/${space.id}/busy`);
        if (busyTabs.length > 0) {
          refuse(space.title, busyTabs);
          return;
        }
      } catch {
        // 判定できなければ削除時の 409 に任せる
      }
      if (!confirmDelete) {
        void runDelete(space);
        return;
      }
      setSkipNextTime(false);
      setTarget(space);
    },
    [confirmDelete, refuse, runDelete]
  );

  const confirm = async () => {
    const space = target;
    setTarget(null);
    if (!space) return;
    if (skipNextTime) {
      setConfirmDelete(false);
      putJson<SpaceSettings>(SETTINGS_PATH, { confirmDelete: false }).catch(() => {
        // 保存できなくても今回の削除は続ける（次回また確認が出るだけ）
      });
    }
    await runDelete(space);
  };

  const dialog = (
    <Dialog
      open={target !== null}
      onOpenChange={(details) => !details.open && setTarget(null)}
      maxWidth="md"
      showCloseButton={false}
    >
      <div className="space-y-4">
        <h2 className="text-lg font-semibold leading-none text-foreground">Delete Space</h2>
        <div className="space-y-2 text-sm">
          <p className="text-foreground">「{target?.title}」を削除しますか？</p>
          <p className="text-muted-foreground">
            ディレクトリ <span className="font-mono">{target && shortenPath(target.path)}</span>{' '}
            とその中のファイルは残ります。タブと編集履歴は削除されます。
          </p>
        </div>
        <div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={skipNextTime}
              onChange={(e) => setSkipNextTime(e.target.checked)}
              className="size-4 accent-primary"
            />
            次回から確認しない
          </label>
          <p className="mt-1 pl-6 text-xs text-muted-foreground">
            Settings の「Space 削除時に確認する」で元に戻せます。
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <DialogClose render={<Button variant="outline" className="cursor-pointer" />}>
            Cancel
          </DialogClose>
          <Button variant="destructive" className="cursor-pointer" onClick={() => void confirm()}>
            Delete
          </Button>
        </div>
      </div>
    </Dialog>
  );

  return { requestDelete, dialog };
}
