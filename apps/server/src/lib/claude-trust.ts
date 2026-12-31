import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { setTimeout as sleep } from 'timers/promises';
import { claudeAdapter } from './agents/claude.js';
import { realpathOr } from './hub.js';

/**
 * Claude Code のフォルダの信頼。信頼は git repo のルートごとに記録され、親フォルダの信頼は中の repo に効かない
 * （worktree には repo の信頼が効く）。`projects["<repo>"].hasTrustDialogAccepted` を手で true にする方法は
 * 公式に案内されている: https://code.claude.com/docs/en/permissions
 */

type JsonObject = Record<string, unknown>;

const TRUST_KEY = 'hasTrustDialogAccepted';
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_RETRY_MS = 50;
/** 持ち主が落ちて残ったロックとみなすまでの時間（動いている持ち主は更新時刻を進める） */
const LOCK_STALE_MS = 15_000;

export class ClaudeTrustError extends Error {}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** configDir はプロファイルの設定ディレクトリ（システム既定は undefined） */
function configFilePath(configDir: string | undefined): string {
  const dir = configDir ?? process.env[claudeAdapter.profile.configDirEnvKey] ?? os.homedir();
  return path.join(dir, '.claude.json');
}

/** 読み取る。知っている形と違えば、壊さないよう例外にする */
async function readConfig(file: string): Promise<{ config: JsonObject; projects: JsonObject }> {
  const text = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    throw new ClaudeTrustError(
      error.code === 'ENOENT'
        ? 'Claude Code の設定がまだありません。Claude を一度起動してからやり直してください。'
        : `${file} を読み取れません: ${error.message}`
    );
  });
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    config = null;
  }
  const projects = isObject(config) ? (config.projects ?? {}) : null;
  if (!isObject(config) || !isObject(projects)) {
    throw new ClaudeTrustError(
      `${file} が想定と違う形式のため、書き込みませんでした。repo のフォルダで claude を起動して信頼してください。`
    );
  }
  return { config, projects };
}

/** 信頼済みの repo のパスかを判定する関数を返す。設定を読めなければ、どれも信頼していないとみなす */
export async function loadTrust(
  configDir: string | undefined
): Promise<(repoPath: string) => Promise<boolean>> {
  const projects = await readConfig(configFilePath(configDir)).then(
    (result) => result.projects,
    (): JsonObject => ({})
  );
  return async (repoPath) => {
    const project = projects[await realpathOr(repoPath)];
    return isObject(project) && project[TRUST_KEY] === true;
  };
}

/** Claude Code 自身が書き込むときと同じロック（`.claude.json.lock` ディレクトリ）を取って実行する */
async function withLock<T>(file: string, run: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    try {
      await fs.mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const stat = await fs.stat(lock).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
      await fs.rmdir(lock).catch(() => undefined);
    } else if (Date.now() > deadline) {
      throw new ClaudeTrustError('Claude Code が設定を更新中です。少し待ってやり直してください。');
    }
    await sleep(LOCK_RETRY_MS);
  }
  try {
    return await run();
  } finally {
    await fs.rmdir(lock).catch(() => undefined);
  }
}

/** repo を信頼済みにする。書き込む前の内容は `.claude.json.tsunagi-backup` に残す */
export async function trustRepos(
  configDir: string | undefined,
  repoPaths: string[]
): Promise<void> {
  const file = configFilePath(configDir);
  const keys = await Promise.all(repoPaths.map(realpathOr));
  // 設定が無いときは、ロックを取る前に理由を返す
  await readConfig(file);
  await withLock(file, async () => {
    const { config, projects } = await readConfig(file);
    const updated = { ...projects };
    for (const key of keys) {
      const project = updated[key] ?? {};
      if (!isObject(project)) {
        throw new ClaudeTrustError(
          `${file} の ${key} が想定と違う形式のため、書き込みませんでした。`
        );
      }
      updated[key] = { ...project, [TRUST_KEY]: true };
    }
    // dotfiles などで symlink にしている場合に、リンクを置き換えない
    const target = await fs.realpath(file);
    const { mode } = await fs.stat(target);
    await fs.copyFile(target, `${file}.tsunagi-backup`);
    const tmp = `${target}.tmp.${randomUUID()}`;
    try {
      await fs.writeFile(tmp, JSON.stringify({ ...config, projects: updated }, null, 2), {
        mode: mode & 0o777,
      });
      await fs.rename(tmp, target);
    } catch (error) {
      await fs.rm(tmp, { force: true });
      throw error;
    }
  });
}
