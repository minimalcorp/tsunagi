import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { simpleGit } from 'simple-git';
import type { SpaceDirectoryCheck } from '@minimalcorp/tsunagi-shared';
import { isInside, tsunagiRoots } from './space-path.js';

/** Space のディレクトリごとの削除（元に戻せないため、消してよいかの判定をここに集める） */

/** ディレクトリごと消せない理由。消せるなら undefined */
async function blockedReason(dir: string): Promise<SpaceDirectoryCheck['blocked']> {
  const stat = await fs.lstat(dir).catch(() => null);
  if (!stat) return 'missing';
  // 保存しているのは作成時の実体パス。途中がシンボリックリンクに変わっていれば別の場所を指している
  const real = await fs.realpath(dir).catch(() => null);
  if (!stat.isDirectory() || real !== dir) return 'moved';

  const home = await fs.realpath(os.homedir()).catch(() => os.homedir());
  const roots = await tsunagiRoots();
  const tsunagi = [roots.workspaces, ...roots.data];
  // ホーム・tsunagi のデータを含む（/ や /home も該当する）、または tsunagi のデータの中
  if ([home, ...tsunagi].some((p) => isInside(p, dir)) || tsunagi.some((p) => isInside(dir, p))) {
    return 'protected';
  }
  return undefined;
}

/** 削除すると失われる git の変更。git 管理外・判定できない時は undefined */
async function detectLoss(dir: string): Promise<SpaceDirectoryCheck['git']> {
  try {
    const git = simpleGit(dir);
    if (!(await git.checkIsRepo())) return undefined;
    const status = await git.raw(['status', '--porcelain', '--', '.']);
    const uncommitted = status.split('\n').filter(Boolean).length;

    // コミットが失われるのは、リポジトリ本体（.git）がこのディレクトリの中にある時だけ
    const commonDir = (await git.raw(['rev-parse', '--git-common-dir'])).trim();
    let unpushed = 0;
    if (isInside(path.resolve(dir, commonDir), dir)) {
      const hasHead = await git.raw(['rev-parse', '--verify', '-q', 'HEAD']).catch(() => '');
      const refs = hasHead.trim() ? ['HEAD', '--branches'] : ['--branches'];
      const count = await git.raw(['rev-list', '--count', ...refs, '--not', '--remotes']);
      unpushed = Number.parseInt(count, 10) || 0;
    }
    return { uncommitted, unpushed };
  } catch {
    return undefined;
  }
}

/** 削除の確認に出す、ディレクトリの状態 */
export async function checkSpaceDirectory(dir: string): Promise<SpaceDirectoryCheck> {
  const blocked = await blockedReason(dir);
  if (blocked) return { blocked };
  return { git: await detectLoss(dir) };
}

export async function isDirectoryRemovable(dir: string): Promise<boolean> {
  return (await blockedReason(dir)) === undefined;
}

/** ディレクトリを中身ごと消す（元に戻せない）。呼び出し側で isDirectoryRemovable を確かめておく */
export async function removeSpaceDirectory(dir: string): Promise<void> {
  // 止めた直後のプロセスが書き込むことがあるため、空でない等の失敗は少し待って再試行する
  await fs.rm(dir, { recursive: true, maxRetries: 5, retryDelay: 200 });
}
