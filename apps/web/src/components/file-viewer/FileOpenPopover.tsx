'use client';

import type { TabOwner } from '@/lib/tab-owner';
import { useState, type ReactNode } from 'react';
import { ArrowRight, FileDiff, FolderOpen, Loader2, Pencil } from 'lucide-react';
import type { FileViewerKind, ViewableFile } from '@minimalcorp/tsunagi-shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { basename, dirname, shortenHome } from '@/components/markdown-viewer/markdown-utils';
import { formatRelativeTime } from '@/components/markdown-viewer/recent-files';
import { apiUrl } from '@/lib/api-url';
import { cn } from '@/lib/utils';
import { FILE_KINDS, FILE_KIND_META, fileKindOf } from './file-kinds';

type EditedFile = ViewableFile & { editedAt: number };

type ListState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; edited: EditedFile[]; worktree: ViewableFile[]; fetchedAt: number };

type KindFilter = FileViewerKind | 'all';

/**
 * タスク / Space の詳細のタブ列からファイルを開く
 * （エージェントが編集したファイル + 作業ディレクトリの git の未コミットの変更 + パス指定）。
 * git 管理外の Space では未コミットの変更は空になる
 */
export function FileOpenPopover({
  owner,
  onOpen,
}: {
  owner: TabOwner;
  onOpen: (filePath: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [filter, setFilter] = useState<KindFilter>('all');
  const [value, setValue] = useState('');

  const fetchList = async () => {
    setList({ status: 'loading' });
    try {
      const ownerParam = owner.kind === 'task' ? 'taskId' : 'spaceId';
      const query = `root=${encodeURIComponent(owner.cwd)}&${ownerParam}=${encodeURIComponent(owner.id)}`;
      const res = await fetch(apiUrl(`/api/files/list?${query}`), { cache: 'no-store' });
      if (!res.ok) throw new Error(res.statusText);
      const body = await res.json();
      setList({
        status: 'ready',
        edited: body.data.edited as EditedFile[],
        worktree: body.data.worktree as ViewableFile[],
        fetchedAt: Date.now(),
      });
    } catch {
      setList({ status: 'error' });
    }
  };

  const choose = (filePath: string) => {
    setOpen(false);
    setValue('');
    onOpen(filePath);
  };

  const trimmed = value.trim();
  const valid = trimmed.startsWith('/') && fileKindOf(trimmed) !== null;

  const matches = (file: ViewableFile) => filter === 'all' || file.kind === filter;
  const edited = list.status === 'ready' ? list.edited.filter(matches) : [];
  const editedPaths = new Set(edited.map((file) => file.path));
  const worktree =
    list.status === 'ready'
      ? list.worktree.filter((file) => matches(file) && !editedPaths.has(file.path))
      : [];

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void fetchList();
      }}
    >
      <PopoverTrigger
        render={<Button size="icon" title="ファイルを開く" aria-label="ファイルを開く" />}
      >
        <FolderOpen className="w-4 h-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 gap-2 p-2">
        <KindFilterBar value={filter} onChange={setFilter} />
        <div className="max-h-96 overflow-y-auto">
          {list.status === 'loading' && (
            <div className="flex items-center gap-2 px-2 py-3 text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              読み込み中…
            </div>
          )}
          {list.status === 'error' && (
            <div className="px-2 py-3 text-destructive">一覧を取得できませんでした</div>
          )}
          {list.status === 'ready' && edited.length === 0 && worktree.length === 0 && (
            <div className="px-2 py-3 text-muted-foreground">開けるファイルがありません</div>
          )}
          {list.status === 'ready' && edited.length > 0 && (
            <FileSection
              title="編集したファイル"
              icon={<Pencil className="size-3" />}
              files={edited}
              time={(file) => (file as EditedFile).editedAt}
              now={list.fetchedAt}
              onChoose={choose}
            />
          )}
          {list.status === 'ready' && worktree.length > 0 && (
            <FileSection
              title="未コミットの変更"
              icon={<FileDiff className="size-3" />}
              files={worktree}
              time={(file) => file.mtimeMs}
              now={list.fetchedAt}
              onChoose={choose}
            />
          )}
        </div>
        <form
          className="flex gap-1.5 border-t border-border px-1 pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) choose(trimmed);
          }}
        >
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="パスを指定して開く（絶対パス）"
            aria-label="ファイルの絶対パス"
            className="h-8 font-mono text-xs"
          />
          <Button type="submit" size="icon-lg" disabled={!valid} aria-label="開く" title="開く">
            <ArrowRight />
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function KindFilterBar({
  value,
  onChange,
}: {
  value: KindFilter;
  onChange: (value: KindFilter) => void;
}) {
  const options: { value: KindFilter; label: string }[] = [
    { value: 'all', label: 'すべて' },
    ...FILE_KINDS.map((kind) => ({ value: kind, label: FILE_KIND_META[kind].label })),
  ];
  return (
    <div role="radiogroup" aria-label="種類" className="flex gap-0.5 rounded-md bg-muted p-0.5">
      {options.map((option) => {
        const Icon = option.value === 'all' ? null : FILE_KIND_META[option.value].icon;
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              'flex h-7 flex-1 items-center justify-center gap-1 rounded-[5px] text-xs font-medium',
              'transition-colors duration-[130ms] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
              selected
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {Icon && <Icon className="size-3.5" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function FileSection({
  title,
  icon,
  files,
  time,
  now,
  onChoose,
}: {
  title: string;
  icon?: ReactNode;
  files: ViewableFile[];
  time: (file: ViewableFile) => number;
  now: number;
  onChoose: (filePath: string) => void;
}) {
  return (
    <section className="pb-1">
      <div className="flex items-center gap-1 px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
        {icon}
        {title}
      </div>
      <ul className="flex flex-col gap-0.5">
        {files.map((file) => {
          const { icon: KindIcon } = FILE_KIND_META[file.kind];
          // worktree 内は相対パス、外は ~ 短縮の絶対パスでディレクトリを示す
          const location = file.relativePath
            ? file.relativePath.includes('/')
              ? dirname(file.relativePath)
              : null
            : shortenHome(dirname(file.path));
          return (
            <li key={file.path}>
              <button
                type="button"
                onClick={() => onChoose(file.path)}
                title={file.path}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left',
                  'transition-colors duration-[130ms] hover:bg-accent active:scale-[0.99]'
                )}
              >
                <KindIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {basename(file.path)}
                  </span>
                  {location && (
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {location}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {formatRelativeTime(time(file), now)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
