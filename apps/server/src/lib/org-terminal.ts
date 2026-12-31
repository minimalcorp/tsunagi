import { ptyManager, type PtySession } from '../pty-manager.js';
import { claudeAdapter } from './agents/claude.js';
import { AgentLaunchError } from './agents/index.js';
import { pluginFilePath, shellQuote } from './agents/launch-util.js';
import { getOrgConfigDir } from './hub-agents.js';
import { listHubOrgs } from './hub.js';

/**
 * 会社の画面の端末。会社のフォルダで `claude agents` を開くだけで、Claude への指示は渡さない。
 *
 * Claude の常駐サービスは、最初に起動した端末の環境変数を全社のセッションに引き継ぐ。
 * そのため会社・repo の環境変数はここでは渡さず（tsunagi-hub-plugin がフォルダから決める）、
 * 会社に割り当てたプロファイルの設定ディレクトリだけを渡す。
 */

const ORG_SESSION_PREFIX = 'org:';

/** `org:<会社>` の会社名。会社の画面の端末でなければ null */
export function orgOfSession(sessionId: string): string | null {
  return sessionId.startsWith(ORG_SESSION_PREFIX)
    ? sessionId.slice(ORG_SESSION_PREFIX.length)
    : null;
}

/** 会社の Claude プロファイルを変えた後の、前のプロファイルのままの端末か */
export async function isStaleOrgSession(session: PtySession): Promise<boolean> {
  const orgName = orgOfSession(session.sessionId);
  if (orgName === null) return false;
  return (
    session.appliedEnv[claudeAdapter.profile.configDirEnvKey] !== (await getOrgConfigDir(orgName))
  );
}

export async function startOrgSession(sessionId: string, orgName: string): Promise<void> {
  const org = (await listHubOrgs()).find(({ name }) => name === orgName);
  if (!org) throw new AgentLaunchError(`${orgName} not found`, 404);

  const { configDirEnvKey, authEnvKeys } = claudeAdapter.profile;
  const configDir = await getOrgConfigDir(orgName);
  const env: Record<string, string> = configDir ? { [configDirEnvKey]: configDir } : {};
  const pluginDir = pluginFilePath('..', 'tsunagi-hub-plugin');
  const command = [
    'claude agents',
    `--cwd ${shellQuote(org.path)}`,
    ...(pluginDir ? [`--plugin-dir ${shellQuote(pluginDir)}`] : []),
  ].join(' ');

  // プロファイルが変わった端末は作り直す
  ptyManager.deleteSession(sessionId);
  const session = ptyManager.createSession(
    sessionId,
    org.path,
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
