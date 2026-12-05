import { randomUUID } from 'crypto';
import { access, mkdir, rename, writeFile } from 'fs/promises';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { getStateDir } from '../data-path.js';
import { applyToolToTodos } from '../tab-todos.js';
import { opencodeEditedPaths } from './edited-paths.js';
import type { AgentAdapter, NormalizedHookEvent } from './types.js';

/**
 * OpenCode（https://opencode.ai）。ローカルLLM（Ollama / LM Studio）専用のエージェントとして使う。
 * モデルの取得・推論サーバーの起動はユーザーが行い、モデルの選択は OpenCode 側（/models）で行う。
 * tsunagi はタブごとの設定（OPENCODE_CONFIG_CONTENT）と、状態通知のプラグインだけを渡す。
 * ユーザーの ~/.config/opencode は変更しない（OPENCODE_CONFIG_CONTENT はそれに重ねて読まれる）
 */

// Fastify(API) の公開ポート。index.ts と同じ既定値・同じ環境変数を見る
const SERVER_PORT = Number(process.env.TSUNAGI_SERVER_PORT) || 2791;
const SERVER_URL = `http://localhost:${SERVER_PORT}`;

/** hook の送信元タブを示すヘッダー（プラグインが PTY の TSUNAGI_SESSION_ID を付ける） */
const TAB_ID_HEADER = 'x-tsunagi-tab-id';

/**
 * タブに対応する OpenCode のセッションID。OpenCode は `ses` で始まる ID しか受け付けないため、
 * タブID（UUID）から決めて `--session` に渡す（無ければ作られ、あれば続きから再開する）。
 * プラグインも同じ規則で自分のセッションを見分ける
 */
export function opencodeSessionId(tabId: string): string {
  return `ses_${tabId.replace(/[^A-Za-z0-9]/g, '')}`;
}

/**
 * 状態通知のプラグイン。OpenCode のイベント・ツールの hook を tsunagi の /api/hooks/opencode に送る。
 * 依存を持たない素の ES Module（@opencode/plugin を import しなくても default export の形で読まれる）。
 * 送信先・タブIDは PTY の環境変数（TSUNAGI_API_BASE / TSUNAGI_SESSION_ID）から読む
 */
const PLUGIN_SOURCE = `// tsunagi が生成する OpenCode プラグイン（タブの状態通知）。手で編集しても起動のたびに上書きされる
const API_BASE = process.env.TSUNAGI_API_BASE;
const TAB_ID = process.env.TSUNAGI_SESSION_ID;
const SESSION_ID = TAB_ID ? 'ses_' + TAB_ID.replace(/[^A-Za-z0-9]/g, '') : undefined;

/** 状態遷移に使うイベント（それ以外は購読しない） */
const EVENT_TYPES = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'permission.asked',
  'permission.replied',
  'session.renamed',
];

/** タブのセッションのイベント名 → tsunagi に送る hook_event_name */
const SESSION_EVENTS = {
  'session.execution.started': 'ExecutionStarted',
  'session.execution.succeeded': 'Stop',
  'session.execution.failed': 'StopFailure',
  'session.execution.interrupted': 'Interrupt',
};

let sessionTitle;

function send(name, extra) {
  if (!API_BASE || !TAB_ID) return Promise.resolve();
  return fetch(API_BASE + '/api/hooks/opencode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tsunagi-Tab-Id': TAB_ID },
    body: JSON.stringify({ hook_event_name: name, session_title: sessionTitle, ...extra }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
}

export default {
  id: 'tsunagi',
  async setup(ctx) {
    const controller = new AbortController();
    (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: EVENT_TYPES, signal: controller.signal })) {
          const data = event.data ?? {};
          if (event.type === 'permission.asked') {
            // subagent（別セッション）の許可待ちでもタブの作業は止まるため、セッションを問わない
            void send('PermissionAsked');
          } else if (event.type === 'permission.replied') {
            void send('PermissionReplied');
          } else if (data.sessionID === SESSION_ID) {
            if (event.type === 'session.renamed') {
              if (typeof data.title === 'string') sessionTitle = data.title;
            } else if (SESSION_EVENTS[event.type]) {
              void send(SESSION_EVENTS[event.type]);
            }
          }
        }
      } catch {
        // 終了時の abort
      }
    })();
    await ctx.tool.hook('execute.after', (event) => {
      if (event.status !== 'completed') return;
      void send('PostToolUse', { tool_name: event.tool, tool_input: event.input, cwd: process.cwd() });
    });
    void send('SessionStart');
    return () => controller.abort();
  },
};
`;

/** 複数タブの同時起動で書きかけのファイルを読まないよう、書き終えてから置き換える */
async function writeAtomic(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, file);
}

function pluginDir(): string {
  return path.join(getStateDir(), 'opencode-plugin');
}

/**
 * tsunagi のタスク管理の手順（skill の本文。計画のツールを todowrite に置き換えた OpenCode 向け）。プラグイン（TSUNAGI_PLUGIN_DIR）が無い
 * 開発環境などでは undefined
 */
async function tsunagiInstructionsFile(): Promise<string | undefined> {
  const pluginRoot = process.env.TSUNAGI_PLUGIN_DIR;
  if (!pluginRoot) return undefined;
  const file = path.resolve(pluginRoot, '..', '..', 'opencode', 'tsunagi-task.md');
  try {
    await access(file);
    return file;
  } catch {
    return undefined;
  }
}

/**
 * 推論サーバーの接続先の上書き（`/v1` まで含めた OpenAI 互換 API の URL）。
 * 未指定なら OpenCode の既定（127.0.0.1:11434 / 127.0.0.1:1234）を自動で探す。
 * tsunagi を Docker で動かす場合はホストの推論サーバーを host.docker.internal で指す
 */
function providerOverrides(): Record<string, { settings: { baseURL: string } }> {
  const providers: Record<string, { settings: { baseURL: string } }> = {};
  const entries = [
    ['ollama', process.env.TSUNAGI_OLLAMA_URL],
    ['lmstudio', process.env.TSUNAGI_LMSTUDIO_URL],
  ] as const;
  for (const [id, url] of entries) {
    if (url) providers[id] = { settings: { baseURL: `${url.replace(/\/+$/, '')}/v1` } };
  }
  return providers;
}

/** タブの OpenCode に重ねる設定（OPENCODE_CONFIG_CONTENT） */
async function buildConfig(): Promise<Record<string, unknown>> {
  const instructions = await tsunagiInstructionsFile();
  const providers = providerOverrides();
  return {
    // バージョンは tsunagi の起動前チェックで管理する（勝手に上がって設定の形式が変わらないように）
    update: 'disable',
    // todos（タブのプログレスバー）の元になる todowrite ツールを有効にする
    experimental: { todo: true },
    plugins: [{ package: pathToFileURL(pluginDir()).href }],
    mcp: {
      servers: {
        tsunagi: { type: 'remote', url: `${SERVER_URL}/api/mcp`, oauth: false },
      },
    },
    ...(instructions && { instructions: [instructions] }),
    ...(Object.keys(providers).length > 0 && { providers }),
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const SIMPLE_EVENTS: Record<string, Exclude<NormalizedHookEvent['kind'], 'tool-post'>> = {
  SessionStart: 'session-start',
  ExecutionStarted: 'prompt',
  PermissionAsked: 'permission',
  // 許可の応答後は実行に戻る
  PermissionReplied: 'prompt',
  Stop: 'stop',
  StopFailure: 'stop-failure',
  // Esc での中断
  Interrupt: 'interrupt',
};

interface OpencodeHookBody {
  hook_event_name?: string;
  session_title?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  cwd?: string;
}

export const opencodeAdapter: AgentAdapter = {
  id: 'opencode',
  label: 'OpenCode',
  cli: 'opencode',
  // 設定の形式（providers / plugins / mcp.servers）・プラグインのイベントを確認したバージョン
  minVersion: [2, 4, 5],

  async resolveLaunchEnv() {
    return {
      env: {
        OPENCODE_CONFIG_CONTENT: JSON.stringify(await buildConfig()),
        // ~/.claude の skills（Claude Code 用）を読み込まない。プロンプトが大きくなり、ローカルLLMでは
        // 最初の応答が遅くなるため。CLAUDE.md（プロジェクトの指示）は読む
        OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1',
      },
      unsetKeys: [],
    };
  },

  async prepareLaunch() {
    await writeAtomic(path.join(pluginDir(), 'index.js'), PLUGIN_SOURCE);
  },

  // --standalone: タブごとに別の設定（OPENCODE_CONFIG_CONTENT）を効かせるため、全タブで共有する
  // バックグラウンドサービスではなく専用のサーバーで動かす。
  // --auto: 明示的に拒否していない操作の許可を求めない（Claude / Codex のタブと揃える）
  async buildCommand(tabId) {
    return `opencode --standalone --auto --session ${shellQuote(opencodeSessionId(tabId))}`;
  },

  normalizeHook({ body, headers }) {
    const header = headers[TAB_ID_HEADER];
    const tabId = Array.isArray(header) ? header[0] : header;
    const { hook_event_name: eventName } = body as OpencodeHookBody;
    if (!tabId || !eventName) return null;

    const kind = SIMPLE_EVENTS[eventName];
    if (kind) return { tabId, kind };

    if (eventName === 'PostToolUse') {
      const { tool_name: toolName, tool_input: input, cwd } = body as OpencodeHookBody;
      const editedPaths = opencodeEditedPaths(toolName, input, cwd);
      return {
        tabId,
        kind: 'tool-post',
        toolName,
        ...(editedPaths.length > 0 && { editedPaths }),
        // todowrite は毎回リスト全体が渡される（Claude Code の TodoWrite と同じ形）
        ...(toolName === 'todowrite' && {
          applyTodos: (current) => applyToolToTodos(current, 'TodoWrite', input, undefined),
        }),
      };
    }
    return null;
  },

  // OpenCode が自動で付けたセッションのタイトル（session.renamed）をプラグインが送ってくる
  async readSessionTitle({ body }) {
    const { session_title: title } = body as OpencodeHookBody;
    return typeof title === 'string' && title.trim() ? title.trim() : null;
  },
};
