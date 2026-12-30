import { ptyManager, type PtySession } from '../pty-manager.js';
import { claudeAdapter } from './agents/claude.js';
import { AgentLaunchError } from './agents/index.js';
import { pluginFilePath, shellQuote } from './agents/launch-util.js';
import { getOrgConfigDir } from './hub-agents.js';
import { listHubOrgs } from './hub.js';

/**
 * 会社の画面の端末。会社のフォルダで `claude agents`（または repo で `claude`）を開くだけで、Claude への指示は渡さない。
 * repo の `claude` は、初めて使う repo で Claude Code の信頼の確認に答えるために使う。
 *
 * Claude の常駐サービスは、最初に起動した端末の環境変数を全社のセッションに引き継ぐ。
 * そのため会社・repo の環境変数はここでは渡さず（tsunagi-hub-plugin がフォルダから決める）、
 * 会社に割り当てたプロファイルの設定ディレクトリだけを渡す。
 */

const ORG_SESSION_PREFIX = 'org:';

/** `org:<会社>`（claude agents）または `org:<会社>/<repo>`（その repo の claude） */
export function orgOfSession(sessionId: string): { org: string; repo?: string } | null {
  if (!sessionId.startsWith(ORG_SESSION_PREFIX)) return null;
  const [org, repo] = sessionId.slice(ORG_SESSION_PREFIX.length).split('/');
  return { org, repo };
}

/** 会社の Claude プロファイルを変えた後の、前のプロファイルのままの端末か */
export async function isStaleOrgSession(session: PtySession): Promise<boolean> {
  const target = orgOfSession(session.sessionId);
  if (!target) return false;
  return (
    session.appliedEnv[claudeAdapter.profile.configDirEnvKey] !==
    (await getOrgConfigDir(target.org))
  );
}

export async function startOrgSession(
  sessionId: string,
  target: { org: string; repo?: string }
): Promise<void> {
  const org = (await listHubOrgs()).find(({ name }) => name === target.org);
  const dir = target.repo ? org?.repos.find(({ name }) => name === target.repo) : org;
  if (!dir) throw new AgentLaunchError(`${target.repo ?? target.org} not found`, 404);

  const { configDirEnvKey, authEnvKeys } = claudeAdapter.profile;
  const configDir = await getOrgConfigDir(target.org);
  const env: Record<string, string> = configDir ? { [configDirEnvKey]: configDir } : {};
  const pluginDir = pluginFilePath('..', 'tsunagi-hub-plugin');
  const command = [
    ...(target.repo ? ['claude'] : ['claude agents', `--cwd ${shellQuote(dir.path)}`]),
    ...(pluginDir ? [`--plugin-dir ${shellQuote(pluginDir)}`] : []),
  ].join(' ');

  // プロファイルが変わった端末は作り直す
  ptyManager.deleteSession(sessionId);
  const session = ptyManager.createSession(
    sessionId,
    dir.path,
    env,
    [...(configDir ? authEnvKeys : []), 'TSUNAGI_SESSION_ID', 'TSUNAGI_OWNER_KIND'],
    { tsunagiPlugin: false }
  );
  // 正常に閉じたら端末も終える（画面は「開き直す」になる）。失敗したときは理由が読めるようシェルを残す。
  // シェルの初期化（プロンプト表示）を待つため少し遅延させて書き込む
  setTimeout(() => {
    if (ptyManager.getSession(sessionId) === session) session.pty.write(`${command} && exit\n`);
  }, 300);
}
