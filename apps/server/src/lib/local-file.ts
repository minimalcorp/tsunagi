import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FileViewerKind } from '@minimalcorp/tsunagi-shared';

/**
 * File Viewer が扱うローカルファイルの検証。
 *
 * 任意パス読み取りにならないよう、絶対パス・拡張子・ファイル種別を realpath 解決後に検証する
 * （symlink で拡張子を偽装されても実体の拡張子で判定する）。
 */

interface KindSpec {
  /** 拡張子 → Content-Type */
  contentTypes: Record<string, string>;
  maxBytes: number;
}

/** viewer の種類と拡張子の対応（Web 側 apps/web/src/components/file-viewer/file-kinds.ts と同じ） */
export const FILE_KINDS: Record<FileViewerKind, KindSpec> = {
  markdown: {
    contentTypes: {
      '.md': 'text/markdown; charset=utf-8',
      '.markdown': 'text/markdown; charset=utf-8',
    },
    maxBytes: 5 * 1024 * 1024,
  },
  image: {
    contentTypes: {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.avif': 'image/avif',
      '.svg': 'image/svg+xml',
    },
    maxBytes: 50 * 1024 * 1024,
  },
  video: {
    contentTypes: {
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
    },
    // Range で部分配信するため全体を読み込まない
    maxBytes: Number.POSITIVE_INFINITY,
  },
};

const KIND_ENTRIES = Object.entries(FILE_KINDS) as [FileViewerKind, KindSpec][];

/** 拡張子から viewer の種類を返す。対応外なら null */
export function fileKindOf(filePath: string): FileViewerKind | null {
  const ext = path.extname(filePath).toLowerCase();
  for (const [kind, spec] of KIND_ENTRIES) {
    if (ext in spec.contentTypes) return kind;
  }
  return null;
}

export function contentTypeOf(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  for (const [, spec] of KIND_ENTRIES) {
    const type = spec.contentTypes[ext];
    if (type) return type;
  }
  return null;
}

/** git ls-files 用の pathspec（大文字拡張子も拾う） */
export function viewablePathspecs(
  kinds: FileViewerKind[] = Object.keys(FILE_KINDS) as FileViewerKind[]
) {
  return kinds.flatMap((kind) =>
    Object.keys(FILE_KINDS[kind].contentTypes).map((ext) => `:(glob,icase)**/*${ext}`)
  );
}

export class LocalFileError extends Error {
  constructor(
    readonly statusCode: 400 | 404 | 413,
    message: string
  ) {
    super(message);
  }
}

export interface ResolvedLocalFile {
  realPath: string;
  kind: FileViewerKind;
  size: number;
  mtimeMs: number;
}

/** 絶対パスを realpath に解決し、許可された種類のファイルであることを検証する */
export async function resolveViewableFile(
  rawPath: unknown,
  allowedKinds?: FileViewerKind[]
): Promise<ResolvedLocalFile> {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new LocalFileError(400, 'path is required');
  }
  if (!path.isAbsolute(rawPath)) {
    throw new LocalFileError(400, 'path must be absolute');
  }

  let realPath: string;
  try {
    realPath = await realpath(rawPath);
  } catch {
    throw new LocalFileError(404, 'File not found');
  }

  const kind = fileKindOf(realPath);
  if (!kind || (allowedKinds && !allowedKinds.includes(kind))) {
    throw new LocalFileError(400, 'Unsupported file type');
  }

  const info = await stat(realPath).catch(() => null);
  if (!info || !info.isFile()) {
    throw new LocalFileError(404, 'File not found');
  }
  if (info.size > FILE_KINDS[kind].maxBytes) {
    throw new LocalFileError(413, 'File too large');
  }

  return { realPath, kind, size: info.size, mtimeMs: info.mtimeMs };
}

export function resolveMarkdownFile(rawPath: unknown): Promise<ResolvedLocalFile> {
  return resolveViewableFile(rawPath, ['markdown']);
}

function serverOrigin(): string {
  const port = Number(process.env.TSUNAGI_SERVER_PORT) || 2791;
  return `http://localhost:${port}`;
}

/** 画像・動画をそのまま返す URL（ブラウザで直接表示できる） */
export function rawFileUrl(realPath: string): string {
  return `${serverOrigin()}/api/files/raw?path=${encodeURIComponent(realPath)}`;
}

/**
 * ファイルを単体で開く URL（Claude/Codex への返却用。PTY と同一マシン前提で localhost）。
 * Markdown は viewer ページ、画像・動画はブラウザの標準表示に任せる
 */
export function fileViewerUrl(realPath: string): string {
  return fileKindOf(realPath) === 'markdown'
    ? `${serverOrigin()}/markdown-viewer?path=${encodeURIComponent(realPath)}`
    : rawFileUrl(realPath);
}
