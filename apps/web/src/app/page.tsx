'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { requestData } from '@/components/settings/settings-ui';
import { isSetupSkipped } from '@/lib/setup-skip';

/** まだ何も使っていないか（リポジトリが無く、どのエージェントにもログインしていない） */
async function isFirstRun(): Promise<boolean> {
  if (isSetupSkipped()) return false;
  const repos = await requestData<unknown[]>('/api/repos');
  if (repos.length > 0) return false;
  // CLI を実行して判定するため時間がかかる。必要なときだけ調べる
  const { completed } = await requestData<{ completed: boolean }>('/api/onboarding/status');
  return !completed;
}

/** 入口。初回は準備（/setup）から、それ以外は Orgs を開く */
export default function Home() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    isFirstRun()
      .catch((error: unknown) => {
        console.error('Failed to check the first run:', error);
        return false;
      })
      .then((firstRun) => {
        if (!cancelled) router.replace(firstRun ? '/setup' : '/orgs');
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <div className="h-screen flex items-center justify-center bg-background">
      <LoadingSpinner size="sm" />
    </div>
  );
}
