import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

/** gh（GitHub CLI）の薄いラッパー。認証情報は gh に任せ、tsunagi では保存しない */

/** gh の認証より優先される環境変数 */
export const GITHUB_TOKEN_KEYS = ['GH_TOKEN', 'GITHUB_TOKEN'];

export function githubTokenOf(env: Record<string, string>): string | undefined {
  return GITHUB_TOKEN_KEYS.map((key) => env[key]).find(Boolean);
}

async function runGh(args: string[], token?: string, timeout = 15_000): Promise<string> {
  const { stdout } = await execFileAsync('gh', args, {
    env: { ...process.env, ...(token && { GH_TOKEN: token }) },
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

export async function isGhInstalled(): Promise<boolean> {
  return runGh(['--version']).then(
    () => true,
    () => false
  );
}

/** 確認のたびに GitHub へ問い合わせないよう、ログイン中のアカウント名を覚えておく */
let account: { token: string; login: string } | null = null;

/** 通信せずに、ログイン済みかを見る。アカウント名だけは初回に GitHub へ問い合わせる */
export async function getGithubLogin(): Promise<{ loggedIn: boolean; account?: string }> {
  const token = await runGh(['auth', 'token', '--hostname', 'github.com']).then(
    (out) => out.trim(),
    () => ''
  );
  if (!token) return { loggedIn: false };
  if (account?.token !== token) {
    const login = await runGh(['api', 'user', '--jq', '.login']).catch(() => '');
    if (!login) return { loggedIn: true };
    account = { token, login: login.trim() };
  }
  return { loggedIn: true, account: account.login };
}

export interface GithubRepo {
  owner: string;
  repo: string;
  private: boolean;
}

/** アクセスできる repo（自分・共同作業者・所属する organization）。最近 push された順 */
export async function listGithubRepos(token?: string): Promise<GithubRepo[]> {
  const out = await runGh(
    [
      'api',
      '--paginate',
      'user/repos?per_page=100&sort=pushed',
      '--jq',
      '.[] | select(.archived | not) | {owner: .owner.login, repo: .name, private} | tojson',
    ],
    token,
    60_000
  );
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as GithubRepo);
}
