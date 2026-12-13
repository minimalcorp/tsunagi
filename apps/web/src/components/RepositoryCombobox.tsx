'use client';

import { useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { Check, ChevronsUpDown, Loader2, Search, X } from 'lucide-react';
import type { Repository } from '@minimalcorp/tsunagi-shared';
import { OwnerAvatar } from '@/components/task-detail/OwnerAvatar';
import { compareText } from '@/lib/sidebar-order';
import { cn } from '@/lib/utils';

/** 候補の値は `owner/repo` の文字列 */
interface OwnerGroup {
  value: string;
  items: string[];
}

function splitKey(key: string): { owner: string; repo: string } {
  const i = key.indexOf('/');
  return { owner: key.slice(0, i), repo: key.slice(i + 1) };
}

/** 入力欄には owner を chip で出すので、repo 名だけを表示する */
const itemToStringLabel = (key: string) => splitKey(key).repo;

/** 入力が `owner/...` の形なら owner と残りに分ける */
const OWNER_PREFIX = /^([^/\s]+)\/(.*)$/;

export interface RepositoryComboboxProps {
  /** null は読み込み中 */
  repositories: Repository[] | null;
  /** `owner/repo`。未選択は '' */
  value: string;
  onChange: (value: string) => void;
  /** マウント時に選ばれている `owner/repo`（入力欄と owner の chip の初期表示に使う） */
  defaultValue?: string;
  /** マウント時の owner 絞り込み。defaultValue があればその owner が優先される */
  defaultOwner?: string;
  /** マウント時に候補を開いておく */
  defaultOpen?: boolean;
  disabled?: boolean;
  id?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
}

/**
 * リポジトリを検索して選ぶ Combobox。
 * owner の絞り込みは入力欄先頭の chip で表し、chip の × か空入力での Backspace で解除する。
 * 初期状態はマウント時の props で決まるため、開き直す時は key を変えて作り直すこと。
 */
export function RepositoryCombobox({
  repositories,
  value,
  onChange,
  defaultValue = '',
  defaultOwner,
  defaultOpen = false,
  disabled = false,
  id,
  inputRef,
}: RepositoryComboboxProps) {
  const [ownerScope, setOwnerScope] = useState<string | null>(() =>
    defaultValue ? splitKey(defaultValue).owner : (defaultOwner ?? null)
  );
  const [inputValue, setInputValue] = useState(() =>
    defaultValue ? splitKey(defaultValue).repo : ''
  );
  const [open, setOpen] = useState(defaultOpen);
  const localInputRef = useRef<HTMLInputElement>(null);
  const resolvedInputRef = inputRef ?? localInputRef;

  const groups = useMemo<OwnerGroup[]>(() => {
    const byOwner = new Map<string, string[]>();
    for (const r of repositories ?? []) {
      byOwner.set(r.owner, [...(byOwner.get(r.owner) ?? []), `${r.owner}/${r.repo}`]);
    }
    return [...byOwner.entries()]
      .sort(([a], [b]) => compareText(a, b))
      .map(([owner, items]) => ({
        value: owner,
        items: items.sort((a, b) => compareText(splitKey(a).repo, splitKey(b).repo)),
      }));
  }, [repositories]);

  const items = useMemo(
    () => (ownerScope ? groups.filter((g) => g.value === ownerScope) : groups),
    [groups, ownerScope]
  );

  // owner で絞り込み中は repo 名だけ、そうでなければ owner/repo 全体で部分一致
  const filter = useMemo(
    () => (item: string, query: string) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      const target = ownerScope ? splitKey(item).repo : item;
      return target.toLowerCase().includes(q);
    },
    [ownerScope]
  );

  const focusInput = () => resolvedInputRef.current?.focus();

  const clearOwnerScope = () => {
    setOwnerScope(null);
    setInputValue('');
    if (value) {
      onChange('');
      // Base UI は選択中の位置（開いた時のハイライト）を閉じている間にしか更新しない。
      // 開いたまま選択を外すと前の位置がハイライトされ、Enter で別の repo が選ばれるため閉じる
      setOpen(false);
    }
  };

  const handleInputValueChange = (next: string, details: Combobox.Root.ChangeEventDetails) => {
    // `owner/` と打ったら owner の chip に変える
    if (!ownerScope && details.reason === 'input-change') {
      const match = OWNER_PREFIX.exec(next);
      const owner =
        match && groups.find((g) => g.value.toLowerCase() === match[1].toLowerCase())?.value;
      if (match && owner) {
        setOwnerScope(owner);
        setInputValue(match[2]);
        return;
      }
    }
    setInputValue(next);
  };

  const handleValueChange = (next: string | null) => {
    if (next) setOwnerScope(splitKey(next).owner);
    onChange(next ?? '');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (
      e.key === 'Backspace' &&
      !e.nativeEvent.isComposing &&
      ownerScope &&
      e.currentTarget.value === ''
    ) {
      e.preventDefault();
      clearOwnerScope();
    }
  };

  const handleClear = () => {
    clearOwnerScope();
    setOpen(false);
    focusInput();
  };

  const showClear = !disabled && (!!value || !!ownerScope || inputValue !== '');

  return (
    <Combobox.Root<string>
      items={items}
      value={value || null}
      onValueChange={handleValueChange}
      inputValue={inputValue}
      onInputValueChange={handleInputValueChange}
      open={open}
      onOpenChange={setOpen}
      itemToStringLabel={itemToStringLabel}
      filter={filter}
      disabled={disabled}
      autoHighlight
    >
      <Combobox.InputGroup
        className={cn(
          'flex h-9 w-full min-w-0 items-center gap-1.5 rounded-md border border-input bg-input/20 pr-1 pl-2.5 text-sm shadow-xs transition-[color,box-shadow] dark:bg-input/30',
          'focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50',
          'data-disabled:pointer-events-none data-disabled:opacity-50'
        )}
        onMouseDown={(e) => {
          // chip や余白のクリックでも入力欄にフォーカスする
          if (e.target === e.currentTarget) {
            e.preventDefault();
            focusInput();
          }
        }}
      >
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {ownerScope && (
          <span
            data-testid="owner-scope-chip"
            className="flex h-6 shrink-0 items-center gap-1 rounded border border-primary/20 bg-primary/10 pr-0.5 pl-1 text-xs text-foreground"
          >
            <OwnerAvatar owner={ownerScope} />
            <span className="max-w-24 truncate sm:max-w-40">{ownerScope}</span>
            <span className="text-muted-foreground">/</span>
            {/* 補助のボタンはキーボードでは Backspace で代わりになるのでタブ順に入れない */}
            <button
              type="button"
              tabIndex={-1}
              disabled={disabled}
              aria-label={`Clear owner filter ${ownerScope}`}
              className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => {
                clearOwnerScope();
                focusInput();
              }}
            >
              <X className="size-3" />
            </button>
          </span>
        )}
        <Combobox.Input
          id={id}
          ref={resolvedInputRef}
          placeholder={ownerScope ? 'Search repository' : 'Search owner/repository'}
          onKeyDown={handleKeyDown}
          className="h-full w-0 min-w-0 flex-1 bg-transparent font-mono text-[13px] text-foreground outline-none placeholder:font-sans placeholder:text-sm placeholder:text-muted-foreground"
        />
        {showClear && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Clear repository"
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={handleClear}
          >
            <X className="size-4" />
          </button>
        )}
        <Combobox.Trigger
          tabIndex={-1}
          aria-label="Show repositories"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ChevronsUpDown className="size-4" />
        </Combobox.Trigger>
      </Combobox.InputGroup>

      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="isolate z-50 outline-none">
          <Combobox.Popup
            data-testid="repository-combobox-popup"
            className={cn(
              'flex max-h-[min(var(--available-height),22rem)] w-(--anchor-width) flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md outline-none',
              'origin-(--transform-origin) duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95'
            )}
          >
            {repositories === null ? (
              <div className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                Loading repositories…
              </div>
            ) : (
              <Combobox.Empty className="px-3 py-6 text-center text-xs text-muted-foreground empty:hidden">
                No repositories found
              </Combobox.Empty>
            )}
            <Combobox.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 outline-none empty:hidden">
              {(group: OwnerGroup) => (
                <Combobox.Group key={group.value} items={group.items} className="pb-1">
                  <Combobox.GroupLabel className="flex items-center gap-1.5 px-2 pt-1.5 pb-1 text-[11px] font-semibold text-muted-foreground">
                    <OwnerAvatar owner={group.value} />
                    <span className="truncate">{group.value}</span>
                  </Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(item: string) => {
                      const { owner, repo } = splitKey(item);
                      return (
                        <Combobox.Item
                          key={item}
                          value={item}
                          className="flex h-8 cursor-default items-center gap-0 rounded-md px-2 font-mono text-[13px] outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                        >
                          {!ownerScope && <span className="text-muted-foreground">{owner}/</span>}
                          <span className="truncate">{repo}</span>
                          <Combobox.ItemIndicator className="ml-auto pl-2 text-primary">
                            <Check className="size-4" />
                          </Combobox.ItemIndicator>
                        </Combobox.Item>
                      );
                    }}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
            {ownerScope && repositories !== null && (
              <div className="shrink-0 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
                <kbd className="rounded bg-muted px-1 font-sans">Backspace</kbd> to search all
                owners
              </div>
            )}
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
