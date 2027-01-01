'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import type { SetupStatus } from '@minimalcorp/tsunagi-shared';
import { NotificationOnboardingDialog } from '@/components/notifications/NotificationOnboardingDialog';
import { AddOrgDialog } from '@/components/org/AddOrgDialog';
import { OrgsContext } from '@/components/org/OrgsContext';
import { OrgsSidebar } from '@/components/org/OrgsSidebar';
import { SpacesAttentionContext, spacesNeedingAttention } from '@/components/SectionSwitch';
import { requestData } from '@/components/settings/settings-ui';
import { useLiveSpaces } from '@/hooks/useLiveSpaces';
import { useOrgShortcuts } from '@/hooks/useOrgShortcuts';
import { useOrgs } from '@/hooks/useOrgs';
import { ownerPagePath } from '@/lib/tab-owner';

/** claude agents を使えない理由。使えるなら null */
function notReadyReason({ claude }: SetupStatus): string | null {
  if (!claude.installed) return 'Claude Code が入っていません';
  if (!claude.supported) {
    return `Claude Code ${claude.version ?? ''} は古いため使えません（${claude.minVersion} 以上が必要）`;
  }
  if (!claude.loggedIn) return 'Claude にログインしていません';
  return null;
}

/** 会社のページ共通のレイアウト（左: 会社の一覧 / 右: その会社の claude agents） */
export default function OrgsLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const params = useParams<{ org?: string }>();
  const currentOrg = params.org && decodeURIComponent(params.org);
  const { orgs, hubRoot } = useOrgs();
  const { spaces } = useLiveSpaces();
  const [adding, setAdding] = useState<{ org?: string } | null>(null);
  const [setup, setSetup] = useState<SetupStatus | null>(null);
  const notReady = setup && notReadyReason(setup);
  const showShortcuts = useOrgShortcuts((index) => {
    const org = orgs[index];
    if (org && org.name !== currentOrg) router.push(ownerPagePath({ kind: 'org', id: org.name }));
  });

  useEffect(() => {
    requestData<SetupStatus>('/api/setup/status')
      .then(setSetup)
      .catch((error: unknown) => console.error('Failed to load setup status:', error));
  }, []);

  const actions = useMemo(() => ({ openAdd: (org?: string) => setAdding({ org }) }), []);

  return (
    <OrgsContext.Provider value={actions}>
      <SpacesAttentionContext.Provider value={spacesNeedingAttention(spaces)}>
        <div className="h-screen flex flex-col bg-background">
          {notReady && (
            <div className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-foreground">
              <AlertTriangle className="size-4 shrink-0 text-warning" />
              {notReady}
              <Link href="/setup" className="text-primary hover:underline">
                準備する
              </Link>
            </div>
          )}
          <div className="flex flex-1 min-h-0">
            <OrgsSidebar
              orgs={orgs}
              currentOrg={currentOrg}
              showShortcuts={showShortcuts}
              onAdd={() => setAdding({})}
            />
            <div className="flex-1 min-w-0">{children}</div>
          </div>
        </div>
        {/* 準備と会社の追加が終わったら、通知の案内（任意・1 回だけ） */}
        {setup && !notReady && orgs.length > 0 && !adding && <NotificationOnboardingDialog />}
        {adding && (
          <AddOrgDialog
            initialOrg={adding.org}
            hubRoot={hubRoot}
            onClose={() => setAdding(null)}
            onAdded={(org) => {
              setAdding(null);
              router.push(ownerPagePath({ kind: 'org', id: org }));
            }}
          />
        )}
      </SpacesAttentionContext.Provider>
    </OrgsContext.Provider>
  );
}
