import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { promisify } from 'util';
import type { CloneToHubResult } from '@minimalcorp/tsunagi-shared';
import { isGitAuthError } from './git-url.js';
import { GITHUB_TOKEN_KEYS, githubTokenOf } from './github-cli.js';
import { writeHubEnv } from './hub-env.js';
import { CLONING_PREFIX, getHubRoot, listHubOrgs } from './hub.js';
import { getEnv } from './repositories/environment.js';
import { createRepo, getRepo, getRepos } from './repositories/repository.js';
import { nonInteractiveGitEnv } from './worktree-manager.js';

const execFileAsync = promisify(execFile);

export class HubCloneError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const REPO_RE = /^(?!\.{1,2}$)(?!-)[A-Za-z0-9._-]+$/;

/** GitHub は大文字小文字を区別しない。既にある会社のフォルダ・登録済みの repo の表記に合わせる */
async function canonicalNames(owner: string, repo: string): Promise<[string, string]> {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const [orgs, registered] = await Promise.all([listHubOrgs(), getRepos()]);
  const row = registered.find((r) => same(r.owner, owner) && same(r.repo, repo));
  if (row) return [row.owner, row.repo];
  const org =
    orgs.find((o) => same(o.name, owner))?.name ??
    registered.find((r) => same(r.owner, owner))?.owner;
  return [org ?? owner, repo];
}

async function gitClone(url: string, dest: string, token: string | undefined): Promise<void> {
  const env = nonInteractiveGitEnv();
  if (token) for (const key of GITHUB_TOKEN_KEYS) env[key] = token;
  await execFileAsync(
    'git',
    [
      // repo に設定したトークンがあれば、普段の認証情報より優先して使う（この clone だけ。設定には残さない）
      ...(token
        ? [
            '-c',
            'credential.https://github.com.helper=',
            '-c',
            'credential.https://github.com.helper=!gh auth git-credential',
          ]
        : []),
      'clone',
      '--quiet',
      '--',
      url,
      dest,
    ],
    { env, maxBuffer: 16 * 1024 * 1024 }
  );
}

/** git のエラーから、実行したコマンドを除いた理由だけを取り出す */
function gitMessage(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr?.trim();
  return stderr || (error instanceof Error ? error.message : String(error));
}

/** clone し、使えた URL を返す。認証で失敗したら、もう一方の方式（HTTPS / SSH）で試し直す */
async function cloneWithFallback(
  owner: string,
  repo: string,
  preferredUrl: string,
  dest: string
): Promise<string> {
  const token = githubTokenOf(await getEnv('repo', owner, repo));
  const https = `https://github.com/${owner}/${repo}.git`;
  const ssh = `git@github.com:${owner}/${repo}.git`;
  const urls = [preferredUrl, preferredUrl.startsWith('http') ? ssh : https];
  const failures: string[] = [];
  for (const url of urls) {
    // 途中で失敗したものを repo として扱わないよう、別名で clone してから置き換える
    const tmp = path.join(path.dirname(dest), `${CLONING_PREFIX}${randomUUID()}`);
    try {
      await gitClone(url, tmp, token);
      await fs.rename(tmp, dest);
      return url;
    } catch (error) {
      await fs.rm(tmp, { recursive: true, force: true });
      const message = gitMessage(error);
      // 認証エラーの判定（"not found"）に当たるが、方式を変えても直らない
      if (/git-lfs.*not found/.test(message)) {
        throw new HubCloneError(
          'この repo は Git LFS を使っています。git-lfs をインストールしてからやり直してください。',
          502
        );
      }
      failures.push(`${url.startsWith('http') ? 'HTTPS' : 'SSH'}: ${message}`);
      if (!isGitAuthError(new Error(message))) break;
    }
  }
  throw new HubCloneError(failures.join('\n'), 502);
}

const exists = (target: string) =>
  fs.stat(target).then(
    () => true,
    () => false
  );

/** 同じ repo の clone が重ならないようにする */
const cloning = new Set<string>();

/**
 * `<hub>/<owner>/<repo>` に clone し、環境変数を設定できるよう tsunagi に登録する。
 * フォルダの信頼は Claude Code の確認に任せる（.claude.json は形式が変わりうるため、tsunagi からは書かない）
 */
export async function cloneToHub(input: {
  owner: string;
  repo: string;
  url?: string;
}): Promise<CloneToHubResult> {
  if (!OWNER_RE.test(input.owner) || !REPO_RE.test(input.repo)) {
    throw new HubCloneError('Invalid repository name', 400);
  }
  const [owner, repo] = await canonicalNames(input.owner, input.repo);
  const orgDir = path.join(await getHubRoot(), owner);
  const dest = path.join(orgDir, repo);
  if (cloning.has(dest)) throw new HubCloneError(`${owner}/${repo} is already being cloned`, 409);
  cloning.add(dest);
  try {
    const registered = await getRepo(owner, repo);
    let url = input.url ?? registered?.cloneUrl ?? `https://github.com/${owner}/${repo}.git`;
    const existed = await exists(path.join(dest, '.git'));
    if (!existed) {
      if (await exists(dest)) {
        throw new HubCloneError(`${dest} already exists and is not a git repository`, 409);
      }
      await fs.mkdir(orgDir, { recursive: true });
      try {
        url = await cloneWithFallback(owner, repo, url, dest);
      } catch (error) {
        // 最初の repo で失敗したら、空の会社を残さない（中身があれば rmdir は失敗する）
        await fs.rmdir(orgDir).catch(() => undefined);
        throw error;
      }
    }
    if (!registered) await createRepo({ owner, repo, cloneUrl: url });
    await writeHubEnv();
    return { owner, repo, path: dest, existed };
  } finally {
    cloning.delete(dest);
  }
}
