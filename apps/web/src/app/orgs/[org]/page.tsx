'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Plus, SlidersHorizontal } from 'lucide-react';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { OrgTerminal } from '@/components/org/OrgTerminal';
import { TrustReposButton } from '@/components/org/TrustReposButton';
import { useOrgActions } from '@/components/org/OrgsContext';
import { SectionSwitch } from '@/components/SectionSwitch';
import { shortenPath } from '@/components/space/space-ui';
import { UpdateIndicator } from '@/components/UpdateIndicator';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useOrgs } from '@/hooks/useOrgs';
import { rememberLastOrg } from '@/lib/last-org';
import { ownerPagePath } from '@/lib/tab-owner';

/** 会社の画面。その会社の `claude agents` をそのまま表示する */
export default function OrgPage() {
  const router = useRouter();
  const name = decodeURIComponent(useParams<{ org: string }>().org);
  const { orgs, hasLoaded } = useOrgs();
  const { openAdd } = useOrgActions();
  const org = orgs.find((o) => o.name === name);
  const exists = org !== undefined;
  useDocumentTitle(name, org?.waiting);

  useEffect(() => {
    if (exists) rememberLastOrg(name);
  }, [exists, name]);

  const openEnv = () => {
    // 設定画面は、最後に選んだ項目を開く
    localStorage.setItem(
      'tsunagi:env-selected-node',
      JSON.stringify({ scope: 'owner', owner: name, label: name })
    );
    const from = ownerPagePath({ kind: 'org', id: name });
    router.push(`/settings?from=${encodeURIComponent(from)}`);
  };

  return (
    <div className="h-full flex flex-col bg-background">
      <div className="p-4 border-b border-border bg-card">
        <div className="flex h-8 items-center gap-3">
          <SectionSwitch current="orgs" />
          {/* 一覧が出ない狭い画面での会社の切り替え */}
          <select
            value={name}
            onChange={(e) => router.push(ownerPagePath({ kind: 'org', id: e.target.value }))}
            aria-label="会社"
            className="h-8 min-w-0 rounded-md border border-input bg-transparent px-2 text-sm md:hidden"
          >
            {orgs.map((o) => (
              <option key={o.name} value={o.name}>
                {o.waiting > 0 ? `${o.name} (${o.waiting})` : o.name}
              </option>
            ))}
          </select>
          <div className="hidden min-w-0 flex-1 items-baseline gap-2 md:flex">
            <h1 className="truncate text-sm font-semibold text-foreground">{name}</h1>
            {org && (
              <span className="truncate font-mono text-xs text-muted-foreground" title={org.path}>
                {shortenPath(org.path)}
              </span>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <UpdateIndicator />
            {org && <TrustReposButton key={name} org={org} />}
            <Button
              variant="outline"
              size="icon-lg"
              onClick={openEnv}
              title="環境変数"
              aria-label="環境変数"
            >
              <SlidersHorizontal />
            </Button>
          </div>
        </div>
      </div>
      <div className="flex-1 min-h-0">
        {org ? (
          <OrgTerminal name={name} orgs={orgs} />
        ) : hasLoaded ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
            <p className="text-sm text-muted-foreground">{name} はまだ追加していません</p>
            <Button size="lg" onClick={() => openAdd(name)}>
              <Plus />
              追加する
            </Button>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            <LoadingSpinner size="sm" />
          </div>
        )}
      </div>
    </div>
  );
}
