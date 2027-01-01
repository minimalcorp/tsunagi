import { execFile } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { readAppSetting, writeAppSetting } from './app-settings.js';
import { normalizeBranchName } from './branch-utils.js';
import { prisma } from './db.js';
import { nonInteractiveGitEnv } from './git-env.js';

/**
 * アップデート後の初回起動時に、使われていない workspaces/<owner>/<repo> の中身を消す。
 * workspaces は廃止した Tasks（1 task = 1 worktree）の置き場所で、新しく作られることはない。
 *
 * 失うと戻せないものは残す:
 * - 未削除の Task の worktree と、Space として開いているディレクトリ
 * - 未 commit の変更・push していない commit がある worktree
 * - push していない commit・stash がある、またはリモートに接続できない .bare
 *
 * repositories の登録は残す（環境変数の設定先・Orgs の候補に使う）。
 */

const execFileAsync = promisify(execFile);

const WORKSPACES_ROOT = path.join(os.homedir(), '.tsunagi', 'workspaces');
/** 消すものの移動先。rename で一瞬で切り離し、時間のかかる削除は起動後に行う */
const TRASH_DIR = path.join(WORKSPACES_ROOT, '.trash');
const SETTING_KEY = 'workspaceCleanup';
const GIT_TIMEOUT_MS = 15_000;
const IGNORED_FILES = new Set(['.DS_Store']);

interface Usage {
  /** 未削除の Task の worktree のパス */
  activeWorktrees: Set<string>;
  /** 削除済みの Task の worktree だったパス */
  deletedWorktrees: Set<string>;
  /** 未削除の Task がある repo のパス */
  activeRepos: Set<string>;
  /** Space のパス（実パス） */
  spaces: string[];
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: { ...nonInteractiveGitEnv(), GIT_OPTIONAL_LOCKS: '0' },
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout.trim();
}

function exists(target: string): Promise<boolean> {
  return fs.access(target).then(
    () => true,
    () => false
  );
}

/** ディレクトリ名の一覧（シンボリックリンクは含まない）。無ければ空 */
async function listDirs(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

async function isEmptyDir(dir: string): Promise<boolean> {
  return (await fs.readdir(dir)).every((name) => IGNORED_FILES.has(name));
}

async function loadUsage(): Promise<Usage> {
  const [tasks, spaces] = await Promise.all([
    prisma.task.findMany({ select: { owner: true, repo: true, branch: true, deletedAt: true } }),
    prisma.space.findMany({ where: { deletedAt: null }, select: { path: true } }),
  ]);
  const usage: Usage = {
    activeWorktrees: new Set(),
    deletedWorktrees: new Set(),
    activeRepos: new Set(),
    spaces: await Promise.all(spaces.map((s) => fs.realpath(s.path).catch(() => s.path))),
  };
  for (const task of tasks) {
    const repoDir = path.join(WORKSPACES_ROOT, task.owner, task.repo);
    const worktree = path.join(repoDir, normalizeBranchName(task.branch));
    if (task.deletedAt) {
      usage.deletedWorktrees.add(worktree);
    } else {
      usage.activeWorktrees.add(worktree);
      usage.activeRepos.add(repoDir);
    }
  }
  return usage;
}

/** dir の中に Space がある、または dir が Space の中にあるか */
async function isUsedBySpace(dir: string, usage: Usage): Promise<boolean> {
  const real = await fs.realpath(dir);
  const contains = (parent: string, child: string) =>
    child === parent || child.startsWith(parent + path.sep);
  return usage.spaces.some((space) => contains(real, space) || contains(space, real));
}

async function isRemovableWorktree(dir: string, usage: Usage): Promise<boolean> {
  if (usage.activeWorktrees.has(dir) || (await isUsedBySpace(dir, usage))) return false;
  if (await isEmptyDir(dir)) return true;

  const dotGit = path.join(dir, '.git');
  const stat = await fs.lstat(dotGit).catch(() => null);
  // tsunagi が作った worktree ではない（利用者が clone したもの等）
  if (stat && !stat.isFile()) return false;

  const gitDir = stat
    ? (await fs.readFile(dotGit, 'utf8')).match(/^gitdir: (.+)$/m)?.[1].trim()
    : undefined;
  // 管理情報が無く git で確かめられないものは、利用者が Task を削除したときの消し残しだけを消す
  if (!gitDir || !(await exists(path.resolve(dir, gitDir)))) return usage.deletedWorktrees.has(dir);
  if (await exists(path.join(path.resolve(dir, gitDir), 'locked'))) return false;

  if (await git(dir, ['status', '--porcelain'])) return false;
  return (await git(dir, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])) === '0';
}

async function isRemovableBare(bare: string): Promise<boolean> {
  // git stash は bare では実行できないため、参照を直接見る
  if (await git(bare, ['for-each-ref', 'refs/stash'])) return false;
  const unpushed = await git(bare, ['rev-list', '--count', '--branches', '--not', '--remotes']);
  if (unpushed !== '0') return false;
  // アクセスできなくなったリモートは clone し直せない（接続できなければ例外になり、残す）
  await git(bare, ['ls-remote', '--heads', 'origin']);
  return true;
}

let trashCount = 0;

async function moveToTrash(target: string): Promise<void> {
  await fs.mkdir(TRASH_DIR, { recursive: true });
  await fs.rename(target, path.join(TRASH_DIR, `${Date.now()}-${process.pid}-${trashCount++}`));
  console.log(`[workspace-cleanup] Removed ${path.relative(WORKSPACES_ROOT, target)}`);
}

/** 判定に失敗したものは残す */
async function removeIf(target: string, check: () => Promise<boolean>): Promise<void> {
  try {
    if (await check()) await moveToTrash(target);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[workspace-cleanup] Kept ${path.relative(WORKSPACES_ROOT, target)}: ${reason}`);
  }
}

async function cleanupRepo(repoDir: string, usage: Usage): Promise<void> {
  const bare = path.join(repoDir, '.bare');
  for (const name of await listDirs(repoDir)) {
    // .default は以前のバージョンが作っていた worktree
    if (name.startsWith('.') && name !== '.default') continue;
    const dir = path.join(repoDir, name);
    await removeIf(dir, () => isRemovableWorktree(dir, usage));
  }

  if (await exists(bare)) {
    await git(bare, ['worktree', 'prune']);
    const rest = (await fs.readdir(repoDir)).filter((n) => n !== '.bare' && !IGNORED_FILES.has(n));
    if (rest.length > 0 || usage.activeRepos.has(repoDir)) return;
    await removeIf(bare, async () => !(await isUsedBySpace(bare, usage)) && isRemovableBare(bare));
  }
  await removeIf(
    repoDir,
    async () => (await isEmptyDir(repoDir)) && !(await isUsedBySpace(repoDir, usage))
  );
}

/**
 * このバージョンで初めて起動したときだけ、使われていないものを切り離す。
 * Space の作成と競合しないよう、リクエストを受け付ける前に呼ぶ。
 */
export async function cleanupWorkspacesAfterUpdate(): Promise<void> {
  // dev 起動では未設定
  const version = process.env.TSUNAGI_VERSION;
  if (!version) return;
  const last = await readAppSetting<{ version: string | null }>(SETTING_KEY, { version: null });
  if (last.version === version) return;

  const usage = await loadUsage();
  const owners = (await listDirs(WORKSPACES_ROOT)).filter((name) => !name.startsWith('.'));
  await Promise.all(
    owners.map(async (owner) => {
      const ownerDir = path.join(WORKSPACES_ROOT, owner);
      await Promise.all(
        (await listDirs(ownerDir)).map((repo) =>
          cleanupRepo(path.join(ownerDir, repo), usage).catch((error: unknown) =>
            console.warn(`[workspace-cleanup] Skipped ${owner}/${repo}:`, error)
          )
        )
      );
      await removeIf(
        ownerDir,
        async () => (await isEmptyDir(ownerDir)) && !(await isUsedBySpace(ownerDir, usage))
      );
    })
  );
  await writeAppSetting(SETTING_KEY, { version });
}

/** 切り離したものを消す。前回途中で終了した分も含むため、起動のたびに呼ぶ */
export async function emptyWorkspaceTrash(): Promise<void> {
  await fs.rm(TRASH_DIR, { recursive: true, force: true });
}
