import type { AgentAuthStatus } from '@minimalcorp/tsunagi-shared';
import { buildClaudeCommand } from '../claude-command.js';
import { ensureClaudeOnboardingCompleted } from '../claude-config-guard.js';
import { TODO_TOOL_NAMES, applyToolToTodos } from '../tab-todos.js';
import { agentCliEnv, runAgentCli } from './cli.js';
import { claudeEditedPaths } from './edited-paths.js';
import { readClaudeTranscriptTitle } from './session-title.js';
import type { AgentProfileSpec, NormalizedHookEvent, ProfileAgentAdapter } from './types.js';

// Claude CLIのhookイベント型
interface ClaudeHookBody {
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  // PreToolUse / PostToolUse / PostToolUseFailure
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: Record<string, unknown>;
}

const SIMPLE_EVENTS: Record<string, Exclude<NormalizedHookEvent['kind'], 'tool-post'>> = {
  // claudeが起動しただけ（まだプロンプト処理していない）
  SessionStart: 'session-start',
  UserPromptSubmit: 'prompt',
  // ツール実行許可待ち
  PermissionRequest: 'permission',
  Stop: 'stop',
  // APIエラーでターン終了
  StopFailure: 'stop-failure',
  // Escキー中断・Ctrl+C・/exit等
  SessionEnd: 'session-end',
};

const claudeProfile: AgentProfileSpec = {
  envKey: 'TSUNAGI_CLAUDE_PROFILE',
  configDirEnvKey: 'CLAUDE_CONFIG_DIR',
  // Claude Code が /login のログインより優先する認証情報
  authEnvKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
  defaultConfigDir: '~/.claude',
  loginCommand: 'claude auth login',

  // `claude auth status --json` でログイン状態を取得する
  async getAuthStatus(configDir) {
    const env = agentCliEnv(claudeProfile, configDir);
    try {
      const { stdout } = await runAgentCli('claude', ['auth', 'status', '--json'], env);
      const raw = JSON.parse(stdout) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
      return {
        loggedIn: raw.loggedIn === true,
        authMethod: str(raw.authMethod),
        email: str(raw.email),
        orgName: str(raw.orgName),
        subscriptionType: str(raw.subscriptionType),
      } satisfies AgentAuthStatus;
    } catch (err) {
      // claude auth status は未ログイン時に非 0 で終了するが、stdout には JSON が出る
      const stdout = (err as { stdout?: string }).stdout;
      if (stdout) {
        try {
          const raw = JSON.parse(stdout) as { loggedIn?: boolean; authMethod?: string };
          return { loggedIn: raw.loggedIn === true, authMethod: raw.authMethod };
        } catch {
          // fallthrough
        }
      }
      return { loggedIn: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  // ログイン情報（macOS は Keychain）を残さないよう、プロファイル削除前に logout する
  async logout(configDir) {
    await runAgentCli('claude', ['auth', 'logout'], agentCliEnv(claudeProfile, configDir));
  },
};

export const claudeAdapter: ProfileAgentAdapter = {
  id: 'claude',
  label: 'Claude Code',
  cli: 'claude',
  // CLAUDE_CODE_PLUGIN_DIRS に対応した最初のバージョン（apps/cli の起動チェックと同じ）
  minVersion: [2, 1, 280],
  profile: claudeProfile,

  async resolveLaunchEnv() {
    return { env: {}, unsetKeys: [] };
  },

  /**
   * claude logout で .claude.json の hasCompletedOnboarding がリセットされていると、次回 claude 起動時に
   * オンボーディングウィザードが表示され --resume/--session-id を前提にした自動起動フローが止まるため補正する。
   * 対象はタブが使う Claude プロファイルの設定ディレクトリ
   */
  async prepareLaunch(env) {
    // PTY は外側 Terminal の環境を継承するため、プロファイル未指定なら外側の CLAUDE_CONFIG_DIR に従う
    const configDir = env.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR;
    await ensureClaudeOnboardingCompleted(configDir);
  },

  async buildCommand(tabId) {
    return buildClaudeCommand(tabId);
  },

  // Claude のセッションIDはタブIDと同じ（--session-id / --resume で揃えている）
  normalizeHook({ body }) {
    const { hook_event_name: eventName, session_id: tabId } = body as ClaudeHookBody;
    if (!tabId || !eventName) return null;

    const kind = SIMPLE_EVENTS[eventName];
    if (kind) return { tabId, kind };

    if (eventName === 'PostToolUse') {
      // ツール実行完了（PermissionRequest後のAllow含む）。TodoWrite / Task 系ツールなら todos も更新する
      const {
        tool_name: toolName,
        tool_input: input,
        tool_response: response,
        cwd,
      } = body as ClaudeHookBody;
      const editedPaths = claudeEditedPaths(toolName, input, cwd);
      return {
        tabId,
        kind: 'tool-post',
        toolName,
        ...(editedPaths.length > 0 && { editedPaths }),
        ...(toolName !== undefined &&
          TODO_TOOL_NAMES.has(toolName) && {
            applyTodos: (current) => applyToolToTodos(current, toolName, input, response),
          }),
      };
    }
    return null;
  },

  // transcript の ai-title（自動で付くタイトル）/ custom-title（/rename）を読む
  async readSessionTitle({ body }) {
    const { transcript_path: transcriptPath } = body as ClaudeHookBody;
    return transcriptPath ? readClaudeTranscriptTitle(transcriptPath) : null;
  },
};
