'use client';

import { useState } from 'react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { DialogClose } from '@/components/ui/dialog-primitives';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/settings/settings-ui';
import { SpacePathField, isUsable, type PathCheck } from './SpacePathField';

export const SPACE_STATUSES: Space['status'][] = [
  'backlog',
  'planning',
  'coding',
  'reviewing',
  'done',
];

const selectClass =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

/** title / description / status の編集。パスは表示のみ（変更は Directory not found から） */
export function EditSpaceDialog({
  space,
  open,
  onOpenChange,
  onSave,
}: {
  space: Space;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (updates: Pick<Space, 'title' | 'description' | 'status'>) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(space.title);
  const [description, setDescription] = useState(space.description);
  const [status, setStatus] = useState(space.status);
  const [saving, setSaving] = useState(false);

  // 開くたびに最新の内容から編集を始める（agent が description を更新している場合があるため）
  const [openedFor, setOpenedFor] = useState<boolean>(false);
  if (open !== openedFor) {
    setOpenedFor(open);
    if (open) {
      setTitle(space.title);
      setDescription(space.description);
      setStatus(space.status);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(details) => onOpenChange(details.open)}
      title="Edit Space"
      maxWidth="2xl"
    >
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          setSaving(true);
          const ok = await onSave({ title: title.trim(), description, status });
          setSaving(false);
          if (ok) onOpenChange(false);
        }}
      >
        <Field label="Directory">
          <p className="break-all rounded-md bg-muted px-3 py-2 font-mono text-xs text-muted-foreground">
            {space.path}
          </p>
        </Field>
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
        </Field>
        <Field label="Status">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as Space['status'])}
            className={selectClass}
          >
            {SPACE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Description">
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={10}
            className="font-mono text-xs"
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <DialogClose
            render={<Button type="button" variant="outline" className="cursor-pointer" />}
          >
            Cancel
          </DialogClose>
          <Button type="submit" className="cursor-pointer" disabled={saving || !title.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** ディレクトリが見つからない Space のパス変更（New Space と同じ補完・判定） */
export function ChangePathDialog({
  space,
  open,
  onOpenChange,
  onChanged,
  onOpenSpace,
}: {
  space: Space;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: (space: Space) => void;
  onOpenSpace: (spaceId: string) => void;
}) {
  const toast = useToast();
  const [path, setPath] = useState(space.path);
  const [check, setCheck] = useState<PathCheck>({ state: 'empty' });
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!isUsable(check)) return;
    setSaving(true);
    try {
      const res = await fetch(apiUrl(`/api/spaces/${space.id}/path`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: check.validation.path }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (body.validation) setCheck({ state: 'done', validation: body.validation });
        throw new Error(body.error ?? res.statusText);
      }
      onOpenChange(false);
      onChanged(body.data.space as Space);
    } catch (error) {
      toast.error(
        undefined,
        'パスを変更できませんでした',
        error instanceof Error ? error.message : undefined
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(details) => onOpenChange(details.open)}
      title="Change path"
      maxWidth="lg"
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Directory">
          <SpacePathField
            value={path}
            onChange={setPath}
            check={check}
            onCheck={setCheck}
            excludeSpaceId={space.id}
            showTemporary={false}
            onOpenSpace={(spaceId) => {
              onOpenChange(false);
              onOpenSpace(spaceId);
            }}
            autoFocus
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <DialogClose
            render={<Button type="button" variant="outline" className="cursor-pointer" />}
          >
            Cancel
          </DialogClose>
          <Button type="submit" className="cursor-pointer" disabled={!isUsable(check) || saving}>
            {check.state === 'done' && check.validation.status === 'create'
              ? 'Create directory & change path'
              : 'Change path'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
