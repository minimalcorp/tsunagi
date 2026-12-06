'use client';

import { useState } from 'react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { DialogClose } from '@/components/ui/dialog-primitives';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/settings/settings-ui';
import { SpacePathField, isUsable, type PathCheck } from './SpacePathField';

function basename(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() ?? '';
}

/**
 * Space の作成。パスは補完・判定付きで入力し、存在しなければディレクトリごと作る。
 * 同じパスの Space があれば作らずにそれを開く（1 directory = 1 Space）
 */
export function NewSpaceDialog({
  open,
  onOpenChange,
  onCreated,
  onOpenSpace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (space: Space) => void;
  onOpenSpace: (spaceId: string) => void;
}) {
  const toast = useToast();
  const [path, setPath] = useState('');
  const [title, setTitle] = useState('');
  const [check, setCheck] = useState<PathCheck>({ state: 'empty' });
  const [submitting, setSubmitting] = useState(false);

  const close = () => {
    onOpenChange(false);
    setPath('');
    setTitle('');
    setCheck({ state: 'empty' });
  };

  const openExisting = (spaceId: string) => {
    close();
    onOpenSpace(spaceId);
  };

  const submit = async () => {
    if (!isUsable(check)) return;
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/spaces'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: check.validation.path, title: title.trim() || undefined }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        // 判定から作成までの間に状況が変わった場合は、最新の判定を出す
        if (body.validation) setCheck({ state: 'done', validation: body.validation });
        throw new Error(body.error ?? res.statusText);
      }
      close();
      onCreated(body.data.space as Space);
    } catch (error) {
      toast.error(
        undefined,
        'Space を作成できませんでした',
        error instanceof Error ? error.message : undefined
      );
    } finally {
      setSubmitting(false);
    }
  };

  const existing =
    check.state === 'done' && check.validation.status === 'space-exists'
      ? check.validation.space
      : undefined;
  const validatedPath = check.state === 'done' ? check.validation.path : path;

  return (
    <Dialog
      open={open}
      onOpenChange={(details) => !details.open && close()}
      title="New Space"
      maxWidth="lg"
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (existing) openExisting(existing.id);
          else void submit();
        }}
      >
        <Field label="Directory">
          <SpacePathField
            value={path}
            onChange={setPath}
            check={check}
            onCheck={setCheck}
            onOpenSpace={openExisting}
            autoFocus
          />
        </Field>
        {!existing && (
          <Field label="Title" hint="省略するとディレクトリ名になります">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={basename(validatedPath) || 'Title'}
            />
          </Field>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <DialogClose
            render={<Button type="button" variant="outline" className="cursor-pointer" />}
          >
            Cancel
          </DialogClose>
          {existing ? (
            <Button type="submit" className="cursor-pointer">
              Open “{existing.title}”
            </Button>
          ) : (
            <Button
              type="submit"
              className="cursor-pointer"
              disabled={!isUsable(check) || submitting}
            >
              {check.state === 'done' && check.validation.status === 'create'
                ? 'Create directory & Space'
                : 'Create Space'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
