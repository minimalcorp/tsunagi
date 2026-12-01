import { FileImage, FileText, FileVideo, type LucideIcon } from 'lucide-react';
import type { FileViewerKind } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';

/** viewer の種類と拡張子の対応（サーバー側 apps/server/src/lib/local-file.ts の FILE_KINDS と同じ） */
export const FILE_KIND_EXTENSIONS: Record<FileViewerKind, readonly string[]> = {
  markdown: ['.md', '.markdown'],
  image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'],
  video: ['.mp4', '.m4v', '.webm', '.mov'],
};

export const FILE_KIND_META: Record<FileViewerKind, { label: string; icon: LucideIcon }> = {
  markdown: { label: 'Markdown', icon: FileText },
  image: { label: '画像', icon: FileImage },
  video: { label: '動画', icon: FileVideo },
};

export const FILE_KINDS = Object.keys(FILE_KIND_EXTENSIONS) as FileViewerKind[];

export function fileKindOf(filePath: string): FileViewerKind | null {
  const dot = filePath.lastIndexOf('.');
  if (dot < filePath.lastIndexOf('/')) return null;
  const ext = filePath.slice(dot).toLowerCase();
  return FILE_KINDS.find((kind) => FILE_KIND_EXTENSIONS[kind].includes(ext)) ?? null;
}

/** 画像・動画を配信する API の URL。`version`（mtime）を変えるとブラウザのキャッシュを使わず取り直す */
export function rawFileHref(filePath: string, version?: number): string {
  const query = `path=${encodeURIComponent(filePath)}${version !== undefined ? `&v=${version}` : ''}`;
  return apiUrl(`/api/files/raw?${query}`);
}

/** 単体で開く URL（Markdown は viewer ページ、画像・動画はブラウザの標準表示） */
export function standaloneHref(filePath: string): string {
  return fileKindOf(filePath) === 'markdown'
    ? `/markdown-viewer?path=${encodeURIComponent(filePath)}`
    : rawFileHref(filePath);
}
