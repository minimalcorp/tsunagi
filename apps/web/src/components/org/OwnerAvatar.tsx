'use client';

import { useState } from 'react';
import { apiUrl } from '@/lib/api-url';
import { cn } from '@/lib/utils';

/** owner 名から決まる色相（同じ owner はどの画面でも同じ色） */
function ownerHue(owner: string): number {
  let hash = 0;
  for (const ch of owner.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % 360;
}

/**
 * GitHub の owner アバター。サーバーのキャッシュから取得し、
 * 取得できなければ頭文字と owner 名から決めた色のアイコンを出す
 */
export function OwnerAvatar({ owner, className }: { owner: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const base = cn('size-4 shrink-0 rounded', className);

  if (failed) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          base,
          'flex items-center justify-center text-[10px] font-semibold text-white'
        )}
        style={{ backgroundColor: `oklch(0.5 0.14 ${ownerHue(owner)})` }}
      >
        {owner.charAt(0).toUpperCase()}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- サーバーがキャッシュした画像を API 経由で表示するため next/image は使えない
    <img
      src={apiUrl(`/api/owners/${encodeURIComponent(owner)}/avatar`)}
      alt=""
      aria-hidden="true"
      className={cn(base, 'bg-muted')}
      onError={() => setFailed(true)}
    />
  );
}
