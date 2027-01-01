'use client';

import { useRef, type ReactElement, type ReactNode } from 'react';
import Link from 'next/link';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { PanelLeftClose, PanelLeftOpen, Plus } from 'lucide-react';
import type { OrgSummary } from '@minimalcorp/tsunagi-shared';
import { shortenPath } from '@/components/space/space-ui';
import { OwnerAvatar } from '@/components/task-detail/OwnerAvatar';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { orgShortcutNumber } from '@/hooks/useOrgShortcuts';
import { useOrgsSidebarCollapsed } from '@/hooks/useOrgsSidebarCollapsed';
import { restoreFocus } from '@/lib/focus-target';
import { ownerPagePath } from '@/lib/tab-owner';
import { cn } from '@/lib/utils';

/** 右側に説明を出す。trigger はそのまま表示する要素 */
function WithTooltip({
  trigger,
  disabled,
  children,
}: {
  trigger: ReactElement;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip disabled={disabled}>
      <TooltipTrigger render={trigger} />
      <TooltipContent side="right" sideOffset={8}>
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

/** Ctrl+Shift+C などで一瞬だけ出ないよう、少し遅らせて出す */
const SHORTCUT_ENTER = 'animate-in fade-in-0 duration-100 delay-150 fill-mode-backwards';

function ShortcutKey({ number, className }: { number: number; className?: string }) {
  return (
    <kbd
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded border border-b-2 border-input bg-muted font-mono text-xs leading-none font-semibold text-popover-foreground',
        className
      )}
    >
      {number}
    </kbd>
  );
}

interface OrgItemProps {
  org: OrgSummary;
  isCurrent: boolean;
  /** Ctrl+Shift と一緒に押すと開く番号。割り当てがなければ null */
  shortcut: number | null;
  /** Ctrl+Shift を押している間 true */
  showShortcut: boolean;
}

const ariaShortcut = (shortcut: number | null) =>
  shortcut === null ? undefined : `Control+Shift+${shortcut}`;

/** 開いた状態の 1 行 */
function OrgRow({ org, isCurrent, shortcut, showShortcut }: OrgItemProps) {
  return (
    <Link
      href={ownerPagePath({ kind: 'org', id: org.name })}
      aria-current={isCurrent ? 'page' : undefined}
      aria-keyshortcuts={ariaShortcut(shortcut)}
      className={cn(
        'flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-accent',
        isCurrent && 'bg-accent'
      )}
    >
      <span className="relative shrink-0">
        <OwnerAvatar owner={org.name} className="size-5" />
        {showShortcut && shortcut !== null && (
          <ShortcutKey number={shortcut} className={cn('absolute inset-0', SHORTCUT_ENTER)} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-foreground">{org.name}</span>
        <span className="block truncate font-mono text-xs text-muted-foreground" title={org.path}>
          {shortenPath(org.path)}
        </span>
      </span>
      {org.waiting > 0 && (
        <span
          className="min-w-5 rounded-full bg-primary px-1.5 text-center text-xs leading-5 tabular-nums text-primary-foreground"
          title="返事を待っているセッション"
          aria-label={`返事待ち ${org.waiting} 件`}
        >
          {org.waiting}
        </span>
      )}
    </Link>
  );
}

/** 閉じた状態の 1 つ。会社名などはツールチップに、Ctrl+Shift を押している間は番号と名前を横に出す */
function OrgIcon({ org, isCurrent, shortcut, showShortcut }: OrgItemProps) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const waiting = org.waiting > 0 ? `返事待ち ${org.waiting} 件` : null;
  return (
    <>
      <WithTooltip
        disabled={showShortcut}
        trigger={
          <Link
            ref={linkRef}
            href={ownerPagePath({ kind: 'org', id: org.name })}
            aria-current={isCurrent ? 'page' : undefined}
            aria-keyshortcuts={ariaShortcut(shortcut)}
            aria-label={waiting ? `${org.name}、${waiting}` : org.name}
            className={cn(
              'relative mx-auto flex size-10 items-center justify-center rounded-md transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
              isCurrent && 'bg-accent'
            )}
          >
            <OwnerAvatar owner={org.name} className="size-6" />
            {waiting && (
              <span
                aria-hidden="true"
                className="absolute top-0 right-0 min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] leading-4 tabular-nums text-primary-foreground ring-2 ring-background dark:ring-card"
              >
                {org.waiting}
              </span>
            )}
          </Link>
        }
      >
        <p className="text-sm font-medium break-all">{org.name}</p>
        <p className="font-mono break-all text-muted-foreground">{shortenPath(org.path)}</p>
        {waiting && <p className="pt-0.5 text-primary">{waiting}</p>}
      </WithTooltip>
      {/* 一覧のスクロール領域で切れないよう、ツールチップと同じ仕組みで外に出す */}
      <TooltipPrimitive.Root open={showShortcut}>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Positioner
            anchor={linkRef}
            side="right"
            sideOffset={14}
            className="pointer-events-none isolate z-50 data-anchor-hidden:invisible"
          >
            <TooltipPrimitive.Popup
              className={cn(
                'flex h-8 max-w-xs items-center gap-2 rounded-lg border bg-popover pr-2.5 pl-1.5 text-sm font-medium text-popover-foreground shadow-md data-closed:hidden',
                isCurrent ? 'border-primary font-semibold' : 'border-border',
                SHORTCUT_ENTER
              )}
            >
              {shortcut !== null && <ShortcutKey number={shortcut} />}
              <span className={cn('truncate', shortcut === null && 'pl-1')}>{org.name}</span>
            </TooltipPrimitive.Popup>
          </TooltipPrimitive.Positioner>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </>
  );
}

/** /orgs 左の会社の一覧。数字は返事を待っているセッションの数。閉じるとアイコンだけになる */
export function OrgsSidebar({
  orgs,
  currentOrg,
  showShortcuts,
  onAdd,
}: {
  orgs: OrgSummary[];
  currentOrg?: string;
  /** 会社を開く番号を出すか（Ctrl+Shift を押している間） */
  showShortcuts: boolean;
  onAdd: () => void;
}) {
  const { collapsed, setCollapsed } = useOrgsSidebarCollapsed();
  const toggleLabel = collapsed ? '一覧を開く' : '一覧を閉じる';
  const OrgItem = collapsed ? OrgIcon : OrgRow;

  const toggle = () => {
    setCollapsed(!collapsed);
    // ボタンに残さず、端末かエディタの直前の場所へ戻す
    restoreFocus();
  };

  return (
    <TooltipProvider>
      {/* 幅は 1 回で切り替える（アニメーションさせると、その間ずっと端末のリサイズが走る） */}
      <aside
        className={cn(
          'hidden md:flex shrink-0 flex-col border-r border-border bg-background dark:bg-card',
          collapsed ? 'w-14' : 'w-72'
        )}
      >
        {/* 右のヘッダー（p-4 + h-8 の行 + border）と高さを揃える */}
        <div
          className={cn(
            'flex h-8 shrink-0 box-content items-center border-b border-border bg-card py-4',
            collapsed ? 'justify-center' : 'justify-end pr-3'
          )}
        >
          <WithTooltip
            trigger={
              <Button
                variant="ghost"
                size="icon-lg"
                className="text-muted-foreground hover:text-foreground"
                aria-label={toggleLabel}
                aria-expanded={!collapsed}
                onClick={toggle}
              >
                {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
              </Button>
            }
          >
            {toggleLabel}
          </WithTooltip>
        </div>
        {/* 閉じた状態ではスクロールバーの幅でアイコンが左にずれるため、バーを出さない（! は globals.css の * への指定を上書きするため） */}
        <ul
          className={cn(
            'flex-1 space-y-0.5 overflow-y-auto py-2',
            collapsed ? '[scrollbar-width:none]!' : 'px-2'
          )}
        >
          {orgs.map((org, index) => (
            <li key={org.name}>
              <OrgItem
                org={org}
                isCurrent={org.name === currentOrg}
                shortcut={orgShortcutNumber(index)}
                showShortcut={showShortcuts}
              />
            </li>
          ))}
        </ul>
        <div className={cn('p-2', collapsed && 'flex justify-center')}>
          {collapsed ? (
            <WithTooltip
              trigger={
                <Button variant="outline" size="icon-lg" aria-label="会社を追加" onClick={onAdd}>
                  <Plus />
                </Button>
              }
            >
              会社を追加
            </WithTooltip>
          ) : (
            <Button variant="outline" size="lg" className="w-full" onClick={onAdd}>
              <Plus />
              会社を追加
            </Button>
          )}
        </div>
      </aside>
    </TooltipProvider>
  );
}
