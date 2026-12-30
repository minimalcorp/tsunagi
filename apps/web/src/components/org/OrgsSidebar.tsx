'use client';

import Link from 'next/link';
import { Plus } from 'lucide-react';
import type { OrgSummary } from '@minimalcorp/tsunagi-shared';
import { shortenPath } from '@/components/space/space-ui';
import { OwnerAvatar } from '@/components/task-detail/OwnerAvatar';
import { Button } from '@/components/ui/button';
import { ownerPagePath } from '@/lib/tab-owner';
import { cn } from '@/lib/utils';

/** /orgs 左の会社の一覧。数字は返事を待っているセッションの数 */
export function OrgsSidebar({
  orgs,
  currentOrg,
  onAdd,
}: {
  orgs: OrgSummary[];
  currentOrg?: string;
  onAdd: () => void;
}) {
  return (
    <aside className="hidden md:flex w-72 shrink-0 flex-col border-r border-border bg-background dark:bg-card">
      {/* 右のヘッダー（p-4 + h-8 の行 + border）と高さを揃える */}
      <div className="flex h-8 shrink-0 box-content items-center border-b border-border bg-card p-4">
        <span className="text-sm font-medium text-foreground">Orgs</span>
      </div>
      <ul className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {orgs.map((org) => {
          const isCurrent = org.name === currentOrg;
          return (
            <li key={org.name}>
              <Link
                href={ownerPagePath({ kind: 'org', id: org.name })}
                aria-current={isCurrent ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-accent',
                  isCurrent && 'bg-accent'
                )}
              >
                <OwnerAvatar owner={org.name} className="size-5" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-foreground">{org.name}</span>
                  <span
                    className="block truncate font-mono text-xs text-muted-foreground"
                    title={org.path}
                  >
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
            </li>
          );
        })}
      </ul>
      <div className="p-2">
        <Button variant="outline" size="lg" className="w-full" onClick={onAdd}>
          <Plus />
          会社を追加
        </Button>
      </div>
    </aside>
  );
}
