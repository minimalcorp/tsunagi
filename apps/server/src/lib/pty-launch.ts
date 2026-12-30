import type { TabMode } from '@minimalcorp/tsunagi-shared';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { ptyManager, type PtySession } from '../pty-manager.js';
import { prisma } from './db.js';
import { resolveTabOwner } from './services/tab-owner.js';
import { getEnv } from './repositories/environment.js';
import { resolveAgentProfileEnv } from './agent-profiles.js';
import { AgentLaunchError as PtyLaunchError, getAgentForMode } from './agents/index.js';
import { SERVER_URL } from './agents/launch-util.js';
import { resolveClaudeTuiEnv } from './claude-tui.js';

// このファイル基準で解決する(cwd 非依存):
//   dev:        apps/server/src/lib      → apps/server/scripts
//   build:      apps/server/dist/lib     → apps/server/scripts
//   npm bundle: <pkg>/dist/server/lib    → <pkg>/dist/scripts
const TSUNAGI_EDITOR_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../scripts/monaco-editor.sh'
);

/** PTY 起動時にクライアントが指定する値（環境変数の自動反映で作り直すときも同じ値を使う） */
export interface PtyLaunchRequest {
  cwd?: string;
  env?: Record<string, string>;
}

export interface PtyLaunch {
  workingDir: string;
  mode: TabMode | undefined;
  /** タブ（Task / Space）に紐づくか。紐づくタブは作業ディレクトリが必須 */
  hasTab: boolean;
  env: Record<string, string>;
  unsetKeys: string[];
}

export { PtyLaunchError };

/**
 * sessionId(=tab_id) から PTY の作業ディレクトリと環境変数を解決する。
 * 環境変数の優先順位: リクエストで渡されたenv > エージェント固有のenv >
 * DB env(global/owner/repo、エージェントのプロファイルを設定ディレクトリに変換) >
 * tsunagi独自の既定値（EDITOR・Claude の TUI レンダラ等）
 */
export async function resolvePtyLaunch(
  sessionId: string,
  request: PtyLaunchRequest
): Promise<PtyLaunch> {
  // タブの持ち主（Task / Space）。持ち主に紐づかない PTY（ログイン等）は Tab レコードが無いため null。
  const tab = await prisma.tab.findUnique({ where: { tabId: sessionId } });
  const owner = tab ? await resolveTabOwner(sessionId) : null;
  if (tab && !owner) throw new PtyLaunchError('Tab owner not found', 404);
  // 削除済みの持ち主（Task は論理削除でタブが残る）のタブでは起動しない
  if (owner && (owner.kind === 'task' ? owner.task.deletedAt : owner.space.deletedAt)) {
    throw new PtyLaunchError(`${owner.kind === 'task' ? 'Task' : 'Space'} has been deleted`, 404);
  }

  // cwd は持ち主からサーバー側で導出する（クライアントの state に依存しない）。
  //   Task: worktree パス / Space: Space のディレクトリ。
  // クライアント指定の cwd は持ち主の無い PTY のフォールバックとしてのみ使う。
  const defaultDir = path.join(os.homedir(), '.tsunagi', 'workspaces');
  let workingDir = owner ? owner.cwd : (request.cwd ?? defaultDir);

  // cwd が存在するか確認。持ち主のあるタブはディレクトリ必須（無ければ起動しない）、
  // それ以外はデフォルトにフォールバック
  try {
    await fs.access(workingDir);
  } catch {
    if (owner) {
      const what = owner.kind === 'task' ? 'Worktree' : 'Directory';
      throw new PtyLaunchError(`${what} not found at ${workingDir}`, 409);
    }
    workingDir = defaultDir;
  }

  // 環境変数: Task は repo スコープまで階層マージ（global → owner → repo、後勝ちで上書き）。
  // Space と持ち主の無い PTY は global のみ。
  // 読み込みに失敗したら起動しない（空の環境変数で起動・作り直しすると設定が抜け落ちるため）
  const dbEnv =
    owner?.kind === 'task'
      ? await getEnv('repo', owner.task.owner, owner.task.repo)
      : await getEnv('global');
  const profile = resolveAgentProfileEnv(dbEnv);

  // エージェント固有の環境変数は DB の環境変数より後に適用する
  const mode = tab?.mode as TabMode | undefined;
  const agent = getAgentForMode(mode);
  const agentEnv = (await agent.resolveLaunchEnv?.()) ?? { env: {}, unsetKeys: [] };
  const providerEnv = agentEnv.env;
  const unsetKeys = [...new Set([...profile.unsetKeys, ...agentEnv.unsetKeys])];

  // tsunagi-editor.sh をデフォルトにすることで Ctrl+G が Monaco Modal を開く。
  // DB / リクエストで EDITOR が明示設定されている場合はそちらが優先される。
  // claude を起動するタブ（terminal タブの Run も claude）には TUI レンダラの設定も既定値として渡す。
  // DB の環境変数で CLAUDE_CODE_NO_FLICKER を明示した場合はそちらが優先される
  const claudeTuiEnv = agent.id === 'claude' ? await resolveClaudeTuiEnv() : {};
  const tsunagiDefaultEnv: Record<string, string> = {
    ...claudeTuiEnv,
    EDITOR: TSUNAGI_EDITOR_PATH,
    TSUNAGI_SESSION_ID: sessionId,
    // タブの持ち主の種類（task / space）。エージェントへの指示・スキルが task / space のツールを選ぶのに使う
    ...(owner && { TSUNAGI_OWNER_KIND: owner.kind }),
    // monaco-editor.sh・エージェントの hook が API(Fastify) を叩くためのベース URL
    TSUNAGI_API_BASE: SERVER_URL,
  };

  return {
    workingDir,
    mode,
    hasTab: Boolean(tab),
    env: { ...tsunagiDefaultEnv, ...profile.env, ...providerEnv, ...request.env },
    unsetKeys,
  };
}

/**
 * 解決済みの launch で PTY を作り、エージェントを起動する。
 * 新規作成（POST /terminal/sessions）と環境変数変更時の作り直し（pty-env-sync）で共用する。
 */
export async function startPtySession(
  sessionId: string,
  launch: PtyLaunch,
  options: { request: PtyLaunchRequest; launchAgent: boolean; command?: string }
): Promise<PtySession> {
  await fs.mkdir(launch.workingDir, { recursive: true });

  const agent = options.launchAgent ? getAgentForMode(launch.mode) : undefined;
  const command = agent ? await agent.buildCommand(sessionId) : options.command;

  const session = ptyManager.createSession(
    sessionId,
    launch.workingDir,
    launch.env,
    launch.unsetKeys,
    {
      request: options.request,
      launchAgent: options.launchAgent,
      syncEnv: true,
    }
  );

  // コマンドが指定されていればPTY起動後にシェルへ書き込む
  if (command) {
    const cmd = command.endsWith('\n') ? command : command + '\n';
    await agent?.prepareLaunch?.(launch.env);
    // シェルの初期化（プロンプト表示）を待つため少し遅延させて書き込む
    setTimeout(() => {
      session.pty.write(cmd);
    }, 300);
  }

  return session;
}

/** 既存 PTY でエージェントを（再）起動する前の補正。PTY 作成時の環境変数のプロファイルを対象にする */
export async function prepareAgentLaunchForSession(
  session: PtySession,
  mode: TabMode | undefined
): Promise<void> {
  await getAgentForMode(mode)?.prepareLaunch?.(session.appliedEnv);
}
