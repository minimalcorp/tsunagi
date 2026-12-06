'use client';

import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Clock,
  FolderCheck,
  FolderPlus,
  GitBranch,
  Loader2,
} from 'lucide-react';
import type { SpacePathValidation } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { STATUS_STYLES } from '@/components/planner/TaskCard';
import { cn } from '@/lib/utils';
import {
  ancestorSpaces,
  descendantTree,
  isStrictlyInside,
  relativeFrom,
} from '@/lib/space-nesting';
import { shortenPath } from './space-ui';

/** 入力が止まってからサーバーに問い合わせるまでの待ち（打鍵ごとに問い合わせない） */
const QUERY_DELAY_MS = 200;

export type PathCheck =
  | { state: 'empty' }
  | { state: 'checking' }
  | { state: 'done'; validation: SpacePathValidation };

/** 判定結果が作成（またはパス変更）に使えるか */
export function isUsable(check: PathCheck): check is {
  state: 'done';
  validation: SpacePathValidation & { status: 'ok' | 'create' };
} {
  return (
    check.state === 'done' &&
    (check.validation.status === 'ok' || check.validation.status === 'create')
  );
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), init);
  if (!res.ok) throw new Error(res.statusText);
  return ((await res.json()) as { data: T }).data;
}

/**
 * Space のディレクトリの入力欄（New Space・Change path 共通）。
 * 入力途中のパスに続くディレクトリをサーバーが補完し、確定したパスをサーバーで判定する
 * （tsunagi の管理領域・既存の Space・存在しないパス・入れ子の警告）
 */
export function SpacePathField({
  value,
  onChange,
  check,
  onCheck,
  excludeSpaceId,
  showTemporary = true,
  onOpenSpace,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  check: PathCheck;
  onCheck: (check: PathCheck) => void;
  /** パス変更時の自分自身（同じパスの Space として扱わない） */
  excludeSpaceId?: string;
  showTemporary?: boolean;
  /** 同じパスの Space がある時に開く */
  onOpenSpace?: (spaceId: string) => void;
  autoFocus?: boolean;
}) {
  const listId = useId();
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [highlight, setHighlight] = useState(-1);
  const [focused, setFocused] = useState(false);

  // 補完候補と判定は入力が止まってから取る。古い応答で上書きしないよう cancel する
  useEffect(() => {
    const raw = value.trim();
    if (!raw) {
      setSuggestions([]);
      onCheck({ state: 'empty' });
      return;
    }
    onCheck({ state: 'checking' });
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetchJson<{ dirs: string[] }>(`/api/fs/dirs?prefix=${encodeURIComponent(raw)}`)
        .then(({ dirs }) => {
          if (cancelled) return;
          // 入力と完全に同じ候補しかなければ出さない
          setSuggestions(dirs.filter((dir) => dir !== raw && dir !== `${raw}/`));
          setHighlight(-1);
        })
        .catch(() => !cancelled && setSuggestions([]));
      fetchJson<SpacePathValidation>('/api/spaces/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: raw, excludeSpaceId }),
      })
        .then((validation) => !cancelled && onCheck({ state: 'done', validation }))
        .catch(
          () =>
            !cancelled &&
            onCheck({
              state: 'done',
              validation: {
                status: 'invalid',
                path: raw,
                message: 'Could not check this path.',
                warnings: [],
              },
            })
        );
    }, QUERY_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // onCheck は親の setState（安定）なので依存に含めない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, excludeSpaceId]);

  const suggestTemporary = async () => {
    try {
      const { path } = await fetchJson<{ path: string }>('/api/spaces/temporary-path');
      onChange(path);
    } catch {
      // 提案できなければ何もしない（手入力はできる）
    }
  };

  const showList = focused && suggestions.length > 0;
  const accept = (dir: string) => {
    onChange(dir);
    setHighlight(-1);
  };

  return (
    <div className="space-y-2">
      <div className="relative flex gap-2">
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (!showList) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHighlight((i) => (i + 1) % suggestions.length);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlight((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
            } else if (e.key === 'Tab' || (e.key === 'Enter' && highlight >= 0)) {
              e.preventDefault();
              accept(suggestions[Math.max(highlight, 0)]);
            } else if (e.key === 'Escape') {
              setSuggestions([]);
            }
          }}
          placeholder="/path/to/directory or ~/work"
          className="font-mono"
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
        />
        {showTemporary && (
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            className="h-9 w-9"
            onClick={() => void suggestTemporary()}
            aria-label="Use a temporary directory"
            title="Use a temporary directory (OS temp)"
          >
            <Clock />
          </Button>
        )}
        {showList && (
          <ul
            id={listId}
            role="listbox"
            className="absolute left-0 right-11 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md"
          >
            {suggestions.map((dir, i) => (
              <li
                key={dir}
                role="option"
                aria-selected={i === highlight}
                // blur より先に選ぶ
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(dir);
                }}
                className={cn(
                  'cursor-pointer truncate rounded-sm px-2 py-1 font-mono text-xs text-foreground hover:bg-accent',
                  i === highlight && 'bg-accent'
                )}
              >
                {dir}
              </li>
            ))}
          </ul>
        )}
      </div>
      <PathCheckMessage check={check} onOpenSpace={onOpenSpace} />
    </div>
  );
}

function Message({
  icon: Icon,
  tone,
  children,
}: {
  icon: typeof Ban;
  tone: 'muted' | 'info' | 'warning' | 'error';
  children: React.ReactNode;
}) {
  const toneClass = {
    muted: 'text-muted-foreground',
    info: 'text-foreground',
    warning: 'text-warning',
    error: 'text-destructive',
  }[tone];
  return (
    <div className={cn('flex items-start gap-2 text-xs', toneClass)}>
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 space-y-1">{children}</div>
    </div>
  );
}

/** 子のリンクを出す上限（残りは件数のみ） */
const MAX_CHILD_LINKS = 5;

/** 入れ子の警告に出す親（近い順）と子（直下のみ）へのリンク */
function NestedSpaceLinks({
  path,
  spaces,
  onOpenSpace,
}: {
  path: string;
  spaces: { id: string; title: string; path: string }[];
  onOpenSpace?: (spaceId: string) => void;
}) {
  const parents = ancestorSpaces(path, spaces).reverse();
  const children = descendantTree(path, spaces).map((node) => node.space);
  const total = spaces.filter((s) => isStrictlyInside(s.path, path)).length;
  const shown = children.slice(0, MAX_CHILD_LINKS);
  const link = (space: { id: string; title: string }, sub: string) => (
    <button
      key={space.id}
      type="button"
      onClick={() => onOpenSpace?.(space.id)}
      disabled={!onOpenSpace}
      className="flex min-w-0 items-center gap-1 text-left text-primary hover:underline disabled:pointer-events-none"
    >
      <span className="truncate">{space.title}</span>
      <span className="truncate font-mono text-[0.65rem] text-muted-foreground">{sub}</span>
      <ArrowRight className="size-3 shrink-0" />
    </button>
  );
  return (
    <div className="space-y-0.5 text-foreground">
      {parents.length > 0 && (
        <>
          <p className="text-[0.65rem] font-medium text-muted-foreground">この中に作られる（親）</p>
          {parents.map((space) => link(space, shortenPath(space.path)))}
        </>
      )}
      {shown.length > 0 && (
        <>
          <p
            className={cn(
              'text-[0.65rem] font-medium text-muted-foreground',
              parents.length > 0 && 'pt-1'
            )}
          >
            この中にある（子）
          </p>
          {shown.map((space) => link(space, relativeFrom(path, space.path)))}
          {total > shown.length && (
            <p className="text-[0.65rem] text-muted-foreground">ほか {total - shown.length} 件</p>
          )}
        </>
      )}
    </div>
  );
}

/** 判定結果の説明（ガードの場合は対応する Task・リポジトリ・Space への導線） */
function PathCheckMessage({
  check,
  onOpenSpace,
}: {
  check: PathCheck;
  onOpenSpace?: (spaceId: string) => void;
}) {
  if (check.state === 'empty') return null;
  if (check.state === 'checking') {
    return (
      <Message icon={Loader2} tone="muted">
        <span>Checking...</span>
      </Message>
    );
  }
  const { validation } = check;

  const warnings = validation.warnings.map((warning) =>
    warning.kind === 'nested' ? (
      <Message key="nested" icon={AlertTriangle} tone="warning">
        <p>
          他の Space と入れ子になります。同じファイルを複数の agent が編集する可能性があります。
        </p>
        <NestedSpaceLinks
          path={validation.path}
          spaces={warning.spaces}
          onOpenSpace={onOpenSpace}
        />
      </Message>
    ) : (
      <Message key="contains-tsunagi" icon={AlertTriangle} tone="warning">
        <p>
          tsunagi のデータ（worktree 等）を含むディレクトリです。agent
          が触れないよう注意してください。
        </p>
      </Message>
    )
  );

  switch (validation.status) {
    case 'ok':
      return (
        <>
          <Message icon={FolderCheck} tone="muted">
            <p className="flex flex-wrap items-center gap-1">
              既存のディレクトリ
              {validation.git && (
                <>
                  <span>·</span>
                  <GitBranch className="size-3" />
                  git リポジトリ{validation.git.branch && `（${validation.git.branch}）`}
                </>
              )}
            </p>
          </Message>
          {warnings}
        </>
      );
    case 'create':
      return (
        <>
          <Message icon={FolderPlus} tone="info">
            <p>このディレクトリは存在しません。Space と一緒に作成します。</p>
          </Message>
          {warnings}
        </>
      );
    case 'managed-task':
      return (
        <Message icon={Ban} tone="error">
          <p>
            このディレクトリは tsunagi の Task が管理する worktree なので、Space にはできません。
          </p>
          {validation.task && (
            <div className="flex items-center gap-2 rounded-md border border-border bg-card p-2 text-foreground">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{validation.task.title}</p>
                <p className="flex items-center gap-1 truncate text-muted-foreground">
                  {validation.task.owner}/{validation.task.repo} · {validation.task.branch}
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[0.65rem]',
                      STATUS_STYLES[validation.task.status]
                    )}
                  >
                    {validation.task.status}
                  </span>
                </p>
              </div>
              <Link
                href={`/tasks/${validation.task.id}`}
                className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline"
              >
                Open task
                <ArrowRight className="size-3" />
              </Link>
            </div>
          )}
        </Message>
      );
    case 'managed-repo':
      return (
        <Message icon={Ban} tone="error">
          <p>
            {validation.repo ? `${validation.repo.owner}/${validation.repo.repo}` : 'この領域'} は
            tsunagi が管理するリポジトリなので、この中は選べません。作業する場合は Task
            を作成してください。
          </p>
          <Link href="/" className="inline-flex items-center gap-1 text-primary hover:underline">
            Open on board
            <ArrowRight className="size-3" />
          </Link>
        </Message>
      );
    case 'space-exists':
      return (
        <Message icon={Ban} tone="error">
          <p>
            このディレクトリには既に Space があります。並行して作業する場合は、その Space
            の中でタブを追加してください。
          </p>
          {validation.space && onOpenSpace && (
            <button
              type="button"
              onClick={() => onOpenSpace(validation.space!.id)}
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              Open “{validation.space.title}”
              <ArrowRight className="size-3" />
            </button>
          )}
        </Message>
      );
    case 'tsunagi-data':
      return (
        <Message icon={Ban} tone="error">
          <p>tsunagi が管理するディレクトリなので、Space にはできません。</p>
        </Message>
      );
    case 'not-dir':
      return (
        <Message icon={Ban} tone="error">
          <p>ディレクトリではありません。</p>
        </Message>
      );
    default:
      return (
        <Message icon={Ban} tone="error">
          <p>絶対パス（/ または ~ から始まるパス）を入力してください。</p>
        </Message>
      );
  }
}
