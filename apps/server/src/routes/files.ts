import { execFile } from 'node:child_process';
import { createReadStream, watch, type FSWatcher } from 'node:fs';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Server as SocketIOServer } from 'socket.io';
import type { FileViewerKind, ViewableFile } from '@minimalcorp/tsunagi-shared';
import {
  LocalFileError,
  contentTypeOf,
  fileKindOf,
  resolveMarkdownFile,
  resolveViewableFile,
  viewablePathspecs,
} from '../lib/local-file.js';
import { listEditedFiles } from '../lib/repositories/edited-files.js';

const execFileAsync = promisify(execFile);

interface FastifyWithIO extends FastifyInstance {
  io: SocketIOServer;
}

interface ToggleBody {
  path?: string;
  offset?: number;
  checked?: boolean;
  mtimeMs?: number;
}

const LIST_LIMIT = 100;
const WATCH_DEBOUNCE_MS = 100;

/** list item の開始位置（mdast position.start.offset）から始まるタスクマーカーにマッチする */
const TASK_MARKER = /^(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\]/;

/**
 * `offset` にある list item のチェック状態を書き換えた文字列を返す。マーカーが無ければ null。
 * Web 側（apps/web/src/components/markdown-viewer/task-toggle.ts）と同じロジック。
 */
export function toggleTaskAt(content: string, offset: number, checked: boolean): string | null {
  if (!Number.isInteger(offset) || offset < 0 || offset >= content.length) return null;
  const match = TASK_MARKER.exec(content.slice(offset, offset + 32));
  if (!match) return null;
  const boxIndex = offset + match[0].length - 2;
  return content.slice(0, boxIndex) + (checked ? 'x' : ' ') + content.slice(boxIndex + 1);
}

/**
 * `git status --porcelain=v1 -z` の出力から現在のパスを取り出す。
 * rename / copy は「新パス\0旧パス」の 2 フィールドなので旧パスを読み飛ばす。削除済みは呼び出し側の stat で落ちる
 */
function parseGitStatusPaths(stdout: string): string[] {
  const fields = stdout.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i];
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    paths.push(entry.slice(3));
    if (status.includes('R') || status.includes('C')) i++;
  }
  return paths;
}

function sendFileError(reply: FastifyReply, error: unknown) {
  if (error instanceof LocalFileError) {
    return reply.status(error.statusCode).send({ error: error.message });
  }
  throw error;
}

/** ファイル単位の監視。atomic rename（エディタの保存）でも追従できるよう親ディレクトリを監視する */
class FileWatchHub {
  private readonly entries = new Map<
    string,
    { watcher: FSWatcher; count: number; timer: NodeJS.Timeout | null }
  >();

  constructor(private readonly io: SocketIOServer) {}

  static room(realPath: string) {
    return `file:${realPath}`;
  }

  acquire(realPath: string) {
    const entry = this.entries.get(realPath);
    if (entry) {
      entry.count += 1;
      return;
    }
    const fileName = path.basename(realPath);
    let watcher: FSWatcher;
    try {
      watcher = watch(path.dirname(realPath), (_event, changed) => {
        if (changed && changed.toString() !== fileName) return;
        const current = this.entries.get(realPath);
        if (!current) return;
        if (current.timer) clearTimeout(current.timer);
        current.timer = setTimeout(() => {
          current.timer = null;
          void this.notify(realPath);
        }, WATCH_DEBOUNCE_MS);
      });
    } catch {
      return;
    }
    watcher.on('error', () => this.dispose(realPath));
    this.entries.set(realPath, { watcher, count: 1, timer: null });
  }

  release(realPath: string) {
    const entry = this.entries.get(realPath);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count <= 0) this.dispose(realPath);
  }

  private dispose(realPath: string) {
    const entry = this.entries.get(realPath);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.watcher.close();
    this.entries.delete(realPath);
  }

  private async notify(realPath: string) {
    const info = await stat(realPath).catch(() => null);
    this.io.to(FileWatchHub.room(realPath)).emit('file:changed', {
      path: realPath,
      exists: Boolean(info?.isFile()),
      mtimeMs: info?.mtimeMs ?? null,
    });
  }

  closeAll() {
    for (const key of [...this.entries.keys()]) this.dispose(key);
  }
}

/** `bytes=start-end` を解釈する。満たせない範囲は 'invalid'、指定なしは null */
function parseRange(header: string | undefined, size: number) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return 'invalid' as const;
  let start: number;
  let end: number;
  if (match[1] === '') {
    // 末尾 N バイト
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start > end || start >= size) return 'invalid' as const;
  return { start, end };
}

export async function filesRoutes(fastify: FastifyInstance) {
  const io = (fastify as FastifyWithIO).io;
  const hub = new FileWatchHub(io);
  fastify.addHook('onClose', async () => hub.closeAll());

  io.on('connection', (socket) => {
    // この socket が監視中のファイル（realpath）。disconnect 時に参照カウントを戻す
    const watching = new Set<string>();

    socket.on('file:watch', async ({ path: rawPath }: { path?: string } = {}) => {
      try {
        const { realPath } = await resolveViewableFile(rawPath);
        if (watching.has(realPath)) return;
        watching.add(realPath);
        await socket.join(FileWatchHub.room(realPath));
        hub.acquire(realPath);
      } catch {
        // 不正なパスは監視しない（表示側は GET でエラーを受け取る）
      }
    });

    socket.on('file:unwatch', async ({ path: rawPath }: { path?: string } = {}) => {
      if (typeof rawPath !== 'string') return;
      const realPath = watching.has(rawPath) ? rawPath : await realpath(rawPath).catch(() => null);
      if (!realPath || !watching.has(realPath)) return;
      watching.delete(realPath);
      await socket.leave(FileWatchHub.room(realPath));
      hub.release(realPath);
    });

    socket.on('disconnect', () => {
      for (const realPath of watching) hub.release(realPath);
      watching.clear();
    });
  });

  // GET /markdown?path=<absolute>
  fastify.get<{ Querystring: { path?: string } }>('/markdown', async (request, reply) => {
    try {
      const file = await resolveMarkdownFile(request.query.path);
      const content = await readFile(file.realPath, 'utf8');
      return reply.send({ data: { path: file.realPath, content, mtimeMs: file.mtimeMs } });
    } catch (error) {
      return sendFileError(reply, error);
    }
  });

  // POST /markdown/toggle  タスクリストのチェックを元ファイルへ書き戻す
  fastify.post<{ Body: ToggleBody }>('/markdown/toggle', async (request, reply) => {
    try {
      const { path: rawPath, offset, checked, mtimeMs } = request.body ?? {};
      if (typeof offset !== 'number' || typeof checked !== 'boolean') {
        return reply.status(400).send({ error: 'offset and checked are required' });
      }
      const file = await resolveMarkdownFile(rawPath);
      // 表示中の内容が古い（他所で変更済み）なら上書きしない
      if (typeof mtimeMs !== 'number' || mtimeMs !== file.mtimeMs) {
        return reply.status(409).send({ error: 'File has been modified' });
      }
      const content = await readFile(file.realPath, 'utf8');
      const next = toggleTaskAt(content, offset, checked);
      if (next === null) {
        return reply.status(409).send({ error: 'Task item not found at offset' });
      }
      await writeFile(file.realPath, next, 'utf8');
      const info = await stat(file.realPath);
      return reply.send({ data: { path: file.realPath, content: next, mtimeMs: info.mtimeMs } });
    } catch (error) {
      return sendFileError(reply, error);
    }
  });

  // GET /files/raw?path=<absolute>  対応ファイルをそのまま配信する（動画は Range に対応）
  // GET /markdown/asset は Markdown 内の相対画像向けの旧名（画像のみ）
  const sendRaw = async (
    rawPath: string | undefined,
    rangeHeader: string | undefined,
    reply: FastifyReply,
    allowedKinds?: FileViewerKind[]
  ) => {
    const file = await resolveViewableFile(rawPath, allowedKinds);
    const contentType = contentTypeOf(file.realPath) ?? 'application/octet-stream';
    reply
      .header('Content-Type', contentType)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'no-cache')
      .header('Accept-Ranges', 'bytes');
    // SVG を直接開かれてもスクリプトが動かないようにする
    if (contentType === 'image/svg+xml') reply.header('Content-Security-Policy', 'sandbox');

    const range = parseRange(rangeHeader, file.size);
    if (range === 'invalid') {
      return reply.status(416).header('Content-Range', `bytes */${file.size}`).send();
    }
    if (range) {
      return reply
        .status(206)
        .header('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`)
        .header('Content-Length', range.end - range.start + 1)
        .send(createReadStream(file.realPath, { start: range.start, end: range.end }));
    }
    return reply.header('Content-Length', file.size).send(createReadStream(file.realPath));
  };

  // GET /files/stat?path=<absolute>  画像・動画 viewer の表示前確認（realpath・種類・サイズ・更新時刻）
  fastify.get<{ Querystring: { path?: string } }>('/files/stat', async (request, reply) => {
    try {
      const file = await resolveViewableFile(request.query.path);
      return reply.send({
        data: { path: file.realPath, kind: file.kind, size: file.size, mtimeMs: file.mtimeMs },
      });
    } catch (error) {
      return sendFileError(reply, error);
    }
  });

  fastify.get<{ Querystring: { path?: string } }>('/files/raw', async (request, reply) => {
    try {
      return await sendRaw(request.query.path, request.headers.range, reply);
    } catch (error) {
      return sendFileError(reply, error);
    }
  });

  fastify.get<{ Querystring: { path?: string } }>('/markdown/asset', async (request, reply) => {
    try {
      return await sendRaw(request.query.path, request.headers.range, reply, ['image']);
    } catch (error) {
      return sendFileError(reply, error);
    }
  });

  // GET /files/list?root=<absolute dir>&taskId=<id> | &spaceId=<id>
  // edited: タブの持ち主（Task / Space）のエージェントが編集したファイル（root 外も含む。編集が新しい順）
  // worktree: root 内で git が未コミットの変更（追加・変更・未追跡）として検知した対応ファイル（更新が新しい順）
  fastify.get<{ Querystring: { root?: string; taskId?: string; spaceId?: string } }>(
    '/files/list',
    async (request, reply) => {
      const { root: rawRoot, taskId, spaceId } = request.query;
      if (typeof rawRoot !== 'string' || !path.isAbsolute(rawRoot)) {
        return reply.status(400).send({ error: 'root must be absolute' });
      }
      const root = await realpath(rawRoot).catch(() => null);
      const rootInfo = root ? await stat(root).catch(() => null) : null;
      if (!root || !rootInfo?.isDirectory()) {
        return reply.status(404).send({ error: 'Directory not found' });
      }

      const toViewable = async (
        absPath: string,
        relativePath?: string
      ): Promise<ViewableFile | null> => {
        const kind = fileKindOf(absPath);
        if (!kind) return null;
        const info = await stat(absPath).catch(() => null);
        if (!info?.isFile()) return null;
        return {
          path: absPath,
          ...(relativePath !== undefined && { relativePath }),
          kind,
          mtimeMs: info.mtimeMs,
        };
      };
      const relativeToRoot = (absPath: string) => {
        const rel = path.relative(root, absPath);
        return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : undefined;
      };

      // git status のパスはリポジトリのトップからの相対なので、絶対パスにしてから root 相対に直す
      let absPaths: string[] = [];
      try {
        const { stdout: top } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], {
          cwd: root,
        });
        const { stdout } = await execFileAsync(
          'git',
          ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...viewablePathspecs()],
          { cwd: root, maxBuffer: 16 * 1024 * 1024 }
        );
        absPaths = parseGitStatusPaths(stdout).map((rel) => path.join(top.trim(), rel));
      } catch {
        // git 管理外は worktree 一覧の対象外
      }
      const worktree = (
        await Promise.all([...new Set(absPaths)].map((abs) => toViewable(abs, relativeToRoot(abs))))
      )
        .filter((file): file is ViewableFile => file !== null)
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, LIST_LIMIT);

      const editedRecords =
        typeof taskId === 'string'
          ? await listEditedFiles({ kind: 'task', id: taskId }, LIST_LIMIT)
          : typeof spaceId === 'string'
            ? await listEditedFiles({ kind: 'space', id: spaceId }, LIST_LIMIT)
            : [];
      const edited = (
        await Promise.all(
          editedRecords.map(async (record) => {
            const file = await toViewable(record.path, relativeToRoot(record.path));
            return file ? { ...file, editedAt: record.editedAt.getTime() } : null;
          })
        )
      ).filter((file): file is ViewableFile & { editedAt: number } => file !== null);

      return reply.send({ data: { root, edited, worktree } });
    }
  );
}
