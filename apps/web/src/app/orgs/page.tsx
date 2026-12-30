'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Plus } from 'lucide-react';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { useOrgActions } from '@/components/org/OrgsContext';
import { SectionSwitch } from '@/components/SectionSwitch';
import { UpdateIndicator } from '@/components/UpdateIndicator';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useOrgs } from '@/hooks/useOrgs';
import { readLastOrg } from '@/lib/last-org';
import { ownerPagePath } from '@/lib/tab-owner';

/** 会社があれば最後に開いた会社へ移る。無ければ追加を促す */
export default function OrgsIndexPage() {
  useDocumentTitle('Orgs');
  const router = useRouter();
  const { orgs, hasLoaded } = useOrgs();
  const { openAdd } = useOrgActions();
  const isEmpty = hasLoaded && orgs.length === 0;

  useEffect(() => {
    if (orgs.length === 0) return;
    const last = readLastOrg();
    const target = orgs.find(({ name }) => name === last) ?? orgs[0];
    router.replace(ownerPagePath({ kind: 'org', id: target.name }));
  }, [orgs, router]);

  return (
    <div className="h-full flex flex-col bg-background">
      <div className="p-4 border-b border-border bg-card">
        <div className="flex h-8 items-center justify-between">
          <SectionSwitch current="orgs" />
          <UpdateIndicator />
        </div>
      </div>
      <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
        {isEmpty ? (
          <>
            <Building2 className="size-10 text-muted-foreground" />
            <p className="font-medium text-foreground">会社がまだありません</p>
            <Button size="lg" onClick={() => openAdd()}>
              <Plus />
              会社を追加
            </Button>
          </>
        ) : (
          <LoadingSpinner size="sm" />
        )}
      </div>
    </div>
  );
}
