'use client';

import { useState, type ReactNode } from 'react';
import { FileX, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { rawFileHref } from './file-kinds';
import { useFileStat, type FileStat } from './useFileStat';

export type ImageFit = 'fit' | 'actual';

export interface MediaViewerContext {
  stat: FileStat | null;
  /** 画像の自然サイズ（読み込み後） */
  dimensions: { width: number; height: number } | null;
  fit: ImageFit;
  setFit: (fit: ImageFit) => void;
  reload: () => void;
}

const ERROR_TITLES: Record<number, string> = {
  400: '開けないファイルです',
  404: 'ファイルが見つかりません',
  413: 'ファイルが大きすぎます',
};

/** 画像・動画の viewer。変更されたら自動で読み込み直す */
export function MediaViewer({
  filePath,
  renderHeader,
  className,
}: {
  /** 表示するファイルの絶対パス。変わる場合は呼び出し側で key={filePath} を付けて作り直す */
  filePath: string;
  renderHeader?: (context: MediaViewerContext) => ReactNode;
  className?: string;
}) {
  const { state, reload } = useFileStat(filePath);
  const [fit, setFit] = useState<ImageFit>('fit');
  const [loaded, setLoaded] = useState<{
    src: string;
    dimensions: { width: number; height: number };
  } | null>(null);
  const stat = state.status === 'ready' ? state.stat : null;
  const src = stat ? rawFileHref(stat.path, stat.mtimeMs) : null;
  const dimensions = loaded && loaded.src === src ? loaded.dimensions : null;

  return (
    <div className={cn('flex h-full min-h-0 flex-col bg-background', className)}>
      {renderHeader?.({ stat, dimensions, fit, setFit, reload: () => void reload() })}
      <div className="relative min-h-0 flex-1">
        {state.status === 'loading' && (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        )}
        {state.status === 'error' && (
          <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-4 py-16 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <FileX className="size-6" />
            </div>
            <p className="text-base font-semibold">
              {ERROR_TITLES[state.httpStatus] ?? '読み込みに失敗しました'}
            </p>
            <code className="max-w-full truncate rounded bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">
              {filePath}
            </code>
            <Button variant="outline" size="lg" onClick={() => void reload()}>
              <RefreshCw />
              再試行
            </Button>
          </div>
        )}
        {stat && src && stat.kind === 'image' && (
          <div
            className={cn(
              'media-checkerboard absolute inset-0 overflow-auto',
              fit === 'fit' && 'flex items-center justify-center p-4'
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- ローカルファイルを API 経由で表示するため next/image は使えない */}
            <img
              src={src}
              alt={stat.path}
              onLoad={(event) => {
                const img = event.currentTarget;
                setLoaded({
                  src,
                  dimensions: { width: img.naturalWidth, height: img.naturalHeight },
                });
              }}
              onClick={() => setFit(fit === 'fit' ? 'actual' : 'fit')}
              title={fit === 'fit' ? 'クリックで原寸表示' : 'クリックで全体表示'}
              className={cn(
                'block',
                fit === 'fit'
                  ? 'max-h-full max-w-full cursor-zoom-in object-contain'
                  : 'm-auto max-w-none cursor-zoom-out'
              )}
            />
          </div>
        )}
        {stat && src && stat.kind === 'video' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black p-4">
            <video
              key={src}
              src={src}
              controls
              playsInline
              preload="metadata"
              className="max-h-full max-w-full"
            />
          </div>
        )}
      </div>
    </div>
  );
}
