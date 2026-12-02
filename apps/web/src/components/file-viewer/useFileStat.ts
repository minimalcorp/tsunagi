'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FileViewerKind } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { useFileWatch } from './useFileWatch';

export interface FileStat {
  /** サーバーが解決した realpath */
  path: string;
  kind: FileViewerKind;
  size: number;
  mtimeMs: number;
}

export type FileStatState =
  | { status: 'loading' }
  | { status: 'error'; httpStatus: number; message: string }
  | { status: 'ready'; stat: FileStat };

async function fetchStat(filePath: string): Promise<FileStatState> {
  try {
    const res = await fetch(apiUrl(`/api/files/stat?path=${encodeURIComponent(filePath)}`), {
      cache: 'no-store',
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { status: 'error', httpStatus: res.status, message: body.error ?? res.statusText };
    }
    return { status: 'ready', stat: body.data as FileStat };
  } catch (error) {
    return {
      status: 'error',
      httpStatus: 0,
      message: error instanceof Error ? error.message : 'Network error',
    };
  }
}

/**
 * 画像・動画の表示前確認と変更監視。変更されたら stat を取り直し、mtime で表示を更新させる。
 * パスが変わったら呼び出し側で key を変えて作り直す前提（初期状態は常に loading）
 */
export function useFileStat(filePath: string) {
  const [state, setState] = useState<FileStatState>({ status: 'loading' });

  const reload = useCallback(async () => setState(await fetchStat(filePath)), [filePath]);

  useEffect(() => {
    let cancelled = false;
    fetchStat(filePath).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const realPath = state.status === 'ready' ? state.stat.path : null;
  useFileWatch(realPath, () => void reload());

  return { state, reload };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
