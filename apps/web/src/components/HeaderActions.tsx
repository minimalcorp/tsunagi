'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Settings } from 'lucide-react';
import { ThemeToggle } from '@/components/ThemeToggle';
import { UpdateIndicator } from '@/components/UpdateIndicator';
import { buttonVariants } from '@/components/ui/button';

/** ヘッダー右側の共通の操作（更新の案内・テーマ・設定）。設定からは元の画面に戻る */
export function HeaderActions() {
  const pathname = usePathname();
  return (
    <div className="flex shrink-0 items-center gap-2">
      <UpdateIndicator />
      <div className="hidden sm:block">
        <ThemeToggle />
      </div>
      <Link
        href={`/settings?from=${encodeURIComponent(pathname)}`}
        className={buttonVariants({ variant: 'outline', size: 'icon-lg' })}
        title="Settings"
        aria-label="Settings"
      >
        <Settings />
      </Link>
    </div>
  );
}
