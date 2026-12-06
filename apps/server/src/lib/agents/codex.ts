import { createHash } from 'crypto';
import { mkdir, readFile } from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { AgentAuthStatus } from '@minimalcorp/tsunagi-shared';
import { getStateDir } from '../data-path.js';
import { prisma } from '../db.js';
import { planToTodos } from '../tab-todos.js';
import { agentCliEnv, runAgentCli } from './cli.js';
import {
  SERVER_URL,
  pluginFilePath,
  shellQuote,
  tabIdFromHeaders,
  writeFileAtomic,
} from './launch-util.js';
import { readCodexThreadName } from './session-title.js';
import type { AgentProfileSpec, NormalizedHookEvent, ProfileAgentAdapter } from './types.js';
import { codexEditedPaths } from './edited-paths.js';
import { finishTurnWatch, watchTurnFailure } from './codex-turn-watch.js';

/** ユーザーに質問するツール。回答を待つ間は応答待ちにする */
const QUESTION_TOOL = 'request_user_input';

/**
 * hook のコマンド。タブごとの値は PTY の env（TSUNAGI_API_BASE / TSUNAGI_SESSION_ID）で渡し、
 * 文字列自体は固定にする（trust のハッシュが変わらないように）。
 * Codex は一部の hook の stdout を JSON の指示として読むため捨て、送信に失敗しても 0 で終える。
 * `${VAR}` 形式は Codex が置換するため使わない
 */
const HOOK_COMMAND =
  `curl -s -m 5 -X POST "$TSUNAGI_API_BASE/api/hooks/codex"` +
  ` -H "X-Tsunagi-Tab-Id: $TSUNAGI_SESSION_ID" -H 'Content-Type: application/json'` +
  ` --data-binary @- >/dev/null 2>&1 || true`;

/**
 * 登録する hook と、その trust 用ラベル（hooks.state のキーとハッシュに使う）。
 * SessionEnd / Interrupt は Codex 側で timeout が最大 3 秒に制限される。
 * matcher を付けた hook はそのツールのときだけ呼ばれる（PreToolUse は質問のツールだけ受け取る）
 */
const HOOK_EVENTS: readonly { event: string; label: string; timeout: number; matcher?: string }[] =
  [
    { event: 'SessionStart', label: 'session_start', timeout: 10 },
    { event: 'UserPromptSubmit', label: 'user_prompt_submit', timeout: 10 },
    { event: 'PermissionRequest', label: 'permission_request', timeout: 10 },
    // ユーザーへの質問（Plan モードの request_user_input）。回答されると PostToolUse が来る
    { event: 'PreToolUse', label: 'pre_tool_use', timeout: 10, matcher: QUESTION_TOOL },
    { event: 'PostToolUse', label: 'post_tool_use', timeout: 10 },
    { event: 'Stop', label: 'stop', timeout: 10 },
    { event: 'Interrupt', label: 'interrupt', timeout: 3 },
    { event: 'SessionEnd', label: 'session_end', timeout: 3 },
  ];

const SIMPLE_EVENTS: Record<string, Exclude<NormalizedHookEvent['kind'], 'tool-post'>> = {
  UserPromptSubmit: 'prompt',
  PermissionRequest: 'permission',
  Stop: 'stop',
  // Esc での中断
  Interrupt: 'interrupt',
  // /exit・Ctrl+C 等
  SessionEnd: 'session-end',
};

interface CodexHookBody {
  hook_event_name?: string;
  session_id?: string;
  /** UserPromptSubmit 等: 実行するターンの ID（会話記録の task_complete の turn_id と同じ） */
  turn_id?: string;
  /** <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-*.jsonl */
  transcript_path?: string | null;
  tool_name?: string;
  tool_input?: unknown;
  cwd?: string;
}

/** TOML のキー・文字列（JSON の文字列表現は TOML の basic string として読める） */
const tomlString = (value: string) => JSON.stringify(value);

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])])
    );
  }
  return value;
}

/**
 * `-c` で渡した hook を承認済みにするハッシュ。Codex は正規化した hook 定義（キーを整列した JSON）の
 * sha256 を trust の照合に使う（codex-rs/hooks/src/engine/discovery.rs の hook_hash）
 */
function hookTrustHash(label: string, timeout: number, matcher?: string): string {
  const identity = {
    event_name: label,
    ...(matcher && { matcher }),
    hooks: [{ type: 'command', command: HOOK_COMMAND, timeout, async: false }],
  };
  return `sha256:${createHash('sha256')
    .update(JSON.stringify(sortKeys(identity)))
    .digest('hex')}`;
}

/**
 * tsunagi 連携用の `-c` 引数。ユーザーの config.toml には書き込まない（このプロセスだけに効く）
 * - hooks: 状態遷移・todos の通知。`-c` で渡した hook の trust は `<session-flags>` のキーで照合される。
 *   キーにドットを含むため、`hooks.state` はインラインテーブルで丸ごと渡す
 * - tools.update_plan: 計画ツール（todos の元）を有効にする
 * - mcp_servers.tsunagi: タスク管理の MCP
 */
function tsunagiConfigArgs(extra: { developerInstructions?: string; agentRoleFile?: string }) {
  const args: string[] = ['--dangerously-bypass-approvals-and-sandbox'];
  const state: string[] = [];
  for (const { event, label, timeout, matcher } of HOOK_EVENTS) {
    const matcherField = matcher ? `matcher=${tomlString(matcher)},` : '';
    args.push(
      '-c',
      `hooks.${event}=[{${matcherField}hooks=[{type="command",command=${tomlString(HOOK_COMMAND)},timeout=${timeout}}]}]`
    );
    state.push(
      `${tomlString(`/<session-flags>/config.toml:${label}:0:0`)}={trusted_hash=${tomlString(hookTrustHash(label, timeout, matcher))}}`
    );
  }
  args.push('-c', `hooks.state={${state.join(',')}}`);
  args.push('-c', 'tools.update_plan.enabled=true');
  args.push('-c', `mcp_servers.tsunagi.url=${tomlString(`${SERVER_URL}/api/mcp`)}`);
  if (extra.developerInstructions) {
    args.push('-c', `developer_instructions=${tomlString(extra.developerInstructions)}`);
  }
  if (extra.agentRoleFile) {
    args.push(
      '-c',
      `agents.tsunagi-task-curator={description=${tomlString(CURATOR_DESCRIPTION)},config_file=${tomlString(extra.agentRoleFile)}}`
    );
  }
  return args;
}

const CURATOR_DESCRIPTION =
  'tsunagiタスクの並び替え（優先度変更）・棚卸し（backlog整理）を専門に行うエージェント。' +
  '「優先度を並び替えて」「棚卸しして」「backlogを整理して」等の要望があった時に使用する。';

/**
 * Claude Code 用のプラグイン（TSUNAGI_PLUGIN_DIR = <marketplace>/plugins/tsunagi-plugin）からの相対パスで
 * Codex 向けの本文を読む。skill は Codex 向けに書き直したもの（<marketplace>/codex）、
 * subagent は vendor 中立のためプラグインのものを共用する
 */
async function readPluginFile(...segments: string[]): Promise<string | undefined> {
  const file = pluginFilePath(...segments);
  if (!file) return undefined;
  try {
    return await readFile(file, 'utf-8');
  } catch {
    return undefined;
  }
}

/** Markdown 先頭の YAML frontmatter を外す */
function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\n[\s\S]*?\n---\n/, '').trimStart();
}

/** subagent の role ファイル（Codex の設定レイヤー）を state ディレクトリに書き出す */
async function writeCuratorRole(): Promise<string | undefined> {
  const markdown = await readPluginFile('agents', 'tsunagi-task-curator.md');
  if (!markdown) return undefined;
  const file = path.join(getStateDir(), 'codex', 'tsunagi-task-curator.toml');
  await writeFileAtomic(
    file,
    `developer_instructions = ${tomlString(stripFrontmatter(markdown))}\n`
  );
  return file;
}

/**
 * codex の起動スクリプトを書き出し、そのパスを返す。`sh <script> [<codex-session-id>]` で起動する。
 * Codex にはセッションIDを指定して新規作成する手段がないため、タブには前回の Codex のセッションIDを
 * 保存しておき（SessionStart hook）、その会話記録が CODEX_HOME にあれば resume、なければ新規作成する。
 * 引数は長く、PTY の1行上限（MAX_CANON）で切り捨てられるためスクリプトに閉じ込める
 */
async function writeLauncher(): Promise<string> {
  const [developerInstructions, agentRoleFile] = await Promise.all([
    readPluginFile('..', '..', 'codex', 'tsunagi-task.md'),
    writeCuratorRole(),
  ]);
  const args = tsunagiConfigArgs({ developerInstructions, agentRoleFile }).map(shellQuote);
  const script = `#!/bin/sh
# usage: launch-codex.sh [<codex-session-id>]
session_id=$1
# 作業フォルダの信頼確認を出さない（Claude の --dangerously-skip-permissions と揃える）。
# -c のキーはドットで区切られパスを書けないため、projects をインラインテーブルで渡す
cwd_key=$(pwd -P | sed 's/[\\\\"]/\\\\&/g')
set -- ${args.join(' \\\n  ')} \\
  -c "projects={\\"$cwd_key\\"={trust_level=\\"trusted\\"}}"
codex_home=\${CODEX_HOME:-$HOME/.codex}
if [ -n "$session_id" ] &&
  [ -n "$(find "$codex_home/sessions" -name "rollout-*-$session_id.jsonl" 2>/dev/null | head -n 1)" ]; then
  exec codex resume "$@" "$session_id"
fi
exec codex "$@"
`;
  const file = path.join(getStateDir(), 'launch-codex.sh');
  await writeFileAtomic(file, script);
  return file;
}

/** JWT の payload を読む（署名は検証しない。表示用） */
function decodeJwtPayload(token: unknown): Record<string, unknown> | undefined {
  if (typeof token !== 'string') return undefined;
  const payload = token.split('.')[1];
  if (!payload) return undefined;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as Record<
      string,
      unknown
    >;
  } catch {
    return undefined;
  }
}

/** ChatGPT ログインのアカウント情報（auth.json の id_token）。keyring 保存などで読めなければ空 */
async function readChatgptAccount(
  codexHome: string
): Promise<Pick<AgentAuthStatus, 'email' | 'subscriptionType'>> {
  try {
    const auth = JSON.parse(await readFile(path.join(codexHome, 'auth.json'), 'utf-8')) as {
      tokens?: { id_token?: unknown };
    };
    const claims = decodeJwtPayload(auth.tokens?.id_token);
    if (!claims) return {};
    const openai = claims['https://api.openai.com/auth'] as Record<string, unknown> | undefined;
    return {
      ...(typeof claims.email === 'string' && { email: claims.email }),
      ...(typeof openai?.chatgpt_plan_type === 'string' && {
        subscriptionType: openai.chatgpt_plan_type,
      }),
    };
  } catch {
    return {};
  }
}

const codexProfile: AgentProfileSpec = {
  envKey: 'TSUNAGI_CODEX_PROFILE',
  configDirEnvKey: 'CODEX_HOME',
  // auth.json のログインより優先される認証情報
  authEnvKeys: ['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'],
  defaultConfigDir: '~/.codex',
  // ブラウザでの OAuth（127.0.0.1:1455 で待ち受け）。戻れない環境ではユーザーが --device-auth に切り替える
  loginCommand: 'codex login',
  // codex login はブラウザでの認証の戻りを 127.0.0.1:1455（使用中なら 1457）で待つ
  loginCallbackPorts: [1455, 1457],

  // `codex login status` は終了コードでログイン状態を返し、stderr に1行だけ方式を出す
  async getAuthStatus(configDir) {
    const env = agentCliEnv(codexProfile, configDir);
    const codexHome = configDir ?? process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
    try {
      const { stdout, stderr } = await runAgentCli('codex', ['login', 'status'], env);
      const line = `${stderr}\n${stdout}`.trim().split('\n').pop() ?? '';
      const method = /^Logged in using (.+?)(?: - .*)?$/.exec(line)?.[1];
      return {
        loggedIn: true,
        authMethod: method,
        ...(method === 'ChatGPT' && (await readChatgptAccount(codexHome))),
      };
    } catch (err) {
      // 未ログインは終了コード 1（"Not logged in"）
      const code = (err as { code?: unknown }).code;
      if (typeof code === 'number') return { loggedIn: false };
      return { loggedIn: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async logout(configDir) {
    await runAgentCli('codex', ['logout'], agentCliEnv(codexProfile, configDir));
  },
};

export const codexAdapter: ProfileAgentAdapter = {
  id: 'codex',
  label: 'Codex',
  cli: 'codex',
  // tsunagi が使う `-c` キー（hooks.state / tools.update_plan 等）を確認したバージョン
  minVersion: [0, 162, 0],
  profile: codexProfile,

  // CODEX_HOME は存在しないと codex が起動しない（プロファイル作成時に作るが、消されていた場合に備える）
  async prepareLaunch(env) {
    if (env.CODEX_HOME) await mkdir(env.CODEX_HOME, { recursive: true });
  },

  async buildCommand(tabId) {
    const [launcher, tab] = await Promise.all([
      writeLauncher(),
      prisma.tab.findUnique({ where: { tabId }, select: { agentSessionId: true } }),
    ]);
    const sessionId = tab?.agentSessionId;
    return sessionId
      ? `sh ${shellQuote(launcher)} ${shellQuote(sessionId)}`
      : `sh ${shellQuote(launcher)}`;
  },

  normalizeHook({ body, headers }) {
    const tabId = tabIdFromHeaders(headers);
    const { hook_event_name: eventName, session_id: sessionId } = body as CodexHookBody;
    if (!tabId || !eventName) return null;

    if (eventName === 'SessionStart') {
      return { tabId, kind: 'session-start', ...(sessionId && { agentSessionId: sessionId }) };
    }
    const kind = SIMPLE_EVENTS[eventName];
    if (kind) return { tabId, kind };

    // matcher で質問のツールだけ届く。回答されると PostToolUse で実行中に戻る
    if (eventName === 'PreToolUse') {
      const { tool_name: toolName } = body as CodexHookBody;
      return toolName === QUESTION_TOOL ? { tabId, kind: 'permission' } : null;
    }

    if (eventName === 'PostToolUse') {
      const { tool_name: toolName, tool_input: input, cwd } = body as CodexHookBody;
      const editedPaths = codexEditedPaths(toolName, input, cwd);
      return {
        tabId,
        kind: 'tool-post',
        toolName,
        ...(editedPaths.length > 0 && { editedPaths }),
        // update_plan は毎回計画全体が渡されるため全置換する
        ...(toolName === 'update_plan' && { applyTodos: () => planToTodos(input) }),
      };
    }
    return null;
  },

  // エラーで終わったターンは hook が来ないため、プロンプトの送信からターンの終わりまで会話記録を見張る
  watchTurn({ body }, event, report) {
    const { tabId } = event;
    if (event.kind === 'prompt') {
      const { transcript_path: transcriptPath, turn_id: turnId } = body as CodexHookBody;
      if (transcriptPath && turnId) {
        watchTurnFailure(tabId, transcriptPath, turnId, () =>
          report({ tabId, kind: 'stop-failure' })
        );
      }
    } else if (event.kind !== 'permission' && event.kind !== 'tool-post') {
      // stop / interrupt / session-end 等: ターンは hook で終わった（残りにエラーの終わりがあれば知らせる）
      finishTurnWatch(tabId);
    }
  },

  // <CODEX_HOME>/session_index.jsonl のスレッド名を読む。CODEX_HOME はタブのプロファイルで変わるため
  // transcript のパスから辿り、無ければ外側の CODEX_HOME → 既定（~/.codex）
  async readSessionTitle({ body }) {
    const { session_id: threadId, transcript_path: transcriptPath } = body as CodexHookBody;
    if (!threadId) return null;
    const codexHome = transcriptPath
      ? path.resolve(path.dirname(transcriptPath), '../../../..')
      : (process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'));
    return readCodexThreadName(path.join(codexHome, 'session_index.jsonl'), threadId);
  },
};
