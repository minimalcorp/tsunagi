import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { simpleGit } from 'simple-git';
import type { SpacePathValidation, SpacePathWarning } from '@minimalcorp/tsunagi-shared';
import { prisma } from './db.js';
import { getTsunagiDataDir } from './data-path.js';
import { normalizeBranchName } from './branch-utils.js';
import * as spaceRepo from './repositories/space.js';

/** worktree の置き場所（worktree-manager.ts と同じ） */
const WORKSPACES_ROOT = path.join(os.homedir(), '.tsunagi', 'workspaces');

/** ディレクトリ補完で返す件数の上限 */
const MAX_DIR_SUGGESTIONS = 50;

/** `~` / `~/...` をホームディレクトリに展開する */
export function expandHome(raw: string): string {
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

/** child が parent 自身か配下か */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** 存在すれば realpath、無ければそのまま（シンボリックリンク越しの比較用） */
async function realpathOr(p: string): Promise<string> {
  return fs.realpath(p).catch(() => p);
}

/** tsunagi のデータディレクトリ（worktree の置き場所を含む）。実体パスで返す */
export async function tsunagiRoots(): Promise<{ workspaces: string; data: string[] }> {
  const data = [...new Set([path.join(os.homedir(), '.tsunagi'), getTsunagiDataDir()])];
  return {
    workspaces: await realpathOr(WORKSPACES_ROOT),
    data: await Promise.all(data.map(realpathOr)),
  };
}

/**
 * 入力パスを絶対パスに正規化する。存在する部分は realpath に揃え、存在しない末尾はそのまま足す。
 * 途中にディレクトリでないものがあれば kind: 'not-dir'
 */
async function normalizePath(
  absolute: string
): Promise<{ kind: 'exists' | 'missing' | 'not-dir'; path: string }> {
  const missing: string[] = [];
  let current = absolute;
  for (;;) {
    const stat = await fs.stat(current).catch(() => null);
    if (stat) {
      const real = await fs.realpath(current);
      if (!stat.isDirectory()) return { kind: 'not-dir', path: path.join(real, ...missing) };
      return {
        kind: missing.length === 0 ? 'exists' : 'missing',
        path: path.join(real, ...missing),
      };
    }
    const parent = path.dirname(current);
    if (parent === current) return { kind: 'missing', path: absolute };
    missing.unshift(path.basename(current));
    current = parent;
  }
}

/** git リポジトリなら現在のブランチ（detached / unborn は branch なし）。git でなければ undefined */
export async function detectGit(dir: string): Promise<SpacePathValidation['git']> {
  try {
    const git = simpleGit(dir);
    if (!(await git.checkIsRepo())) return undefined;
    const branch = (
      await git.raw(['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')
    ).trim();
    return { branch: branch || undefined };
  } catch {
    return undefined;
  }
}

/**
 * Space に使うパスを判定する（作成時・パス変更時）。
 * tsunagi が管理する領域（worktree / bare repo / データディレクトリ）は選ばせず、
 * 対応する Task・リポジトリを返して UI から案内させる。
 * excludeSpaceId: パス変更時の自分自身（同じパスの Space として扱わない）
 */
type ManagedPath =
  | { kind: 'task'; task: { id: string; title: string } }
  | { kind: 'repo'; owner: string; repo: string };

/**
 * workspaces/<owner>/<repo> の中なら、Task の worktree かリポジトリ領域（bare / .default / Task の無い worktree）か。
 * Task の worktree は Space としても開ける（Tasks から移る時に、途中の作業を続けられるようにするため）
 */
async function findManagedPath(target: string, workspaces: string): Promise<ManagedPath | null> {
  if (!isInside(target, workspaces)) return null;
  const [owner, repo, dir] = path.relative(workspaces, target).split(path.sep).filter(Boolean);
  if (!owner || !repo) return null;
  if (dir && dir !== '.bare' && dir !== '.default') {
    const tasks = await prisma.task.findMany({
      where: { owner, repo, deletedAt: null },
      select: { id: true, title: true, branch: true },
    });
    const task = tasks.find((t) => normalizeBranchName(t.branch) === dir);
    if (task) return { kind: 'task', task: { id: task.id, title: task.title } };
  }
  return { kind: 'repo', owner, repo };
}

export async function validateSpacePath(
  raw: unknown,
  options: { excludeSpaceId?: string } = {}
): Promise<SpacePathValidation> {
  const input = typeof raw === 'string' ? expandHome(raw.trim()) : '';
  if (!input || !path.isAbsolute(input)) {
    return {
      status: 'invalid',
      path: input,
      message: 'Enter an absolute path (e.g. /home/me/work or ~/work).',
      warnings: [],
    };
  }

  const normalized = await normalizePath(path.resolve(input));
  const target = normalized.path;
  if (normalized.kind === 'not-dir') {
    return { status: 'not-dir', path: target, message: 'Not a directory.', warnings: [] };
  }

  // 1. tsunagi の管理領域（worktree / bare repo / データディレクトリ）は選べない
  const roots = await tsunagiRoots();
  const managed = await findManagedPath(target, roots.workspaces);
  if (managed?.kind === 'repo') {
    const { owner, repo } = managed;
    return {
      status: 'managed-repo',
      path: target,
      message: `${owner}/${repo} is a repository managed by tsunagi.`,
      repo: { owner, repo },
      warnings: [],
    };
  }
  if (!managed && [roots.workspaces, ...roots.data].some((root) => isInside(target, root))) {
    return {
      status: 'tsunagi-data',
      path: target,
      message: 'This directory is managed by tsunagi.',
      warnings: [],
    };
  }

  // 2. 同じパスの Space があれば作らずにそれを開かせる（1 directory = 1 Space）
  const existing = await spaceRepo.findSpaceByPath(target);
  if (existing && existing.id !== options.excludeSpaceId) {
    return {
      status: 'space-exists',
      path: target,
      message: 'A Space already exists for this directory.',
      space: { id: existing.id, title: existing.title },
      warnings: [],
    };
  }

  // 3. 作成はできるが知らせること
  const warnings: SpacePathWarning[] = [];
  if (managed) warnings.push({ kind: 'managed-task', task: managed.task });
  const nested = (await spaceRepo.getSpaces()).filter(
    (space) =>
      space.id !== options.excludeSpaceId &&
      (isInside(space.path, target) || isInside(target, space.path))
  );
  if (nested.length > 0) {
    warnings.push({
      kind: 'nested',
      spaces: nested.map((space) => ({ id: space.id, title: space.title, path: space.path })),
    });
  }
  if ([roots.workspaces, ...roots.data].some((root) => isInside(root, target))) {
    warnings.push({ kind: 'contains-tsunagi' });
  }

  if (normalized.kind === 'missing') {
    return {
      status: 'create',
      path: target,
      message: 'This directory does not exist. It will be created with the Space.',
      warnings,
    };
  }
  return { status: 'ok', path: target, git: await detectGit(target), warnings };
}

/** 入力途中のパスに続くディレクトリの候補（補完用） */
export async function listDirectorySuggestions(rawPrefix: unknown): Promise<string[]> {
  const prefix = typeof rawPrefix === 'string' ? expandHome(rawPrefix) : '';
  if (!prefix || !path.isAbsolute(prefix)) return [];
  const endsWithSep = prefix.endsWith('/');
  const dir = endsWithSep ? prefix : path.dirname(prefix);
  const fragment = endsWithSep ? '' : path.basename(prefix);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const lower = fragment.toLowerCase();
  return entries
    .filter((entry) => {
      // シンボリックリンクはディレクトリを指す場合もあるため候補に含める（判定は validate で行う）
      if (!entry.isDirectory() && !entry.isSymbolicLink()) return false;
      // 隠しディレクトリは「.」から入力した時だけ出す
      if (entry.name.startsWith('.') && !fragment.startsWith('.')) return false;
      return entry.name.toLowerCase().startsWith(lower);
    })
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_DIR_SUGGESTIONS)
    .map((name) => path.join(dir, name) + '/');
}

/** 一時ディレクトリのパスを提案する（OS の一時ディレクトリ配下。まだ存在しない名前） */
export async function suggestTemporaryPath(): Promise<string> {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n, i) => String(n).padStart(i === 0 ? 4 : 2, '0'))
    .join('');
  const tmp = await realpathOr(os.tmpdir());
  for (;;) {
    const candidate = path.join(tmp, `tsunagi-${date}-${Math.random().toString(36).slice(2, 6)}`);
    const exists = await fs
      .access(candidate)
      .then(() => true)
      .catch(() => false);
    if (!exists) return candidate;
  }
}
