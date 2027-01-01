import { access } from 'fs/promises';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { getStateDir } from '../data-path.js';
import { applyToolToTodos } from '../tab-todos.js';
import { OPENCODE_EDIT_TOOLS, opencodeEditedPaths } from './edited-paths.js';
import {
  SERVER_URL,
  pluginFilePath,
  shellQuote,
  tabIdFromHeaders,
  writeFileAtomic,
} from './launch-util.js';
import type { AgentAdapter, NormalizedHookEvent } from './types.js';

/**
 * OpenCode（https://opencode.ai）。ローカルLLM（Ollama / LM Studio）専用のエージェントとして使う。
 * モデルの取得・推論サーバーの起動はユーザーが行い、モデルの選択は OpenCode 側（/models）で行う。
 * tsunagi はタブごとの設定（OPENCODE_CONFIG_CONTENT）と、状態通知のプラグインだけを渡す。
 * ユーザーの ~/.config/opencode は変更しない（OPENCODE_CONFIG_CONTENT はそれに重ねて読まれる）
 */

/**
 * タブに対応する OpenCode のセッションID。OpenCode は `ses` で始まる ID しか受け付けないため、
 * タブID（UUID）から決めて `--session` に渡す（無ければ作られ、あれば続きから再開する）。
 * プラグインにも同じ関数を埋め込み、自分のセッションを見分ける
 */
function opencodeSessionId(tabId: string): string {
  return `ses_${tabId.replace(/[^A-Za-z0-9]/g, '')}`;
}

/**
 * 状態通知のプラグイン。OpenCode のイベント・ツールの hook を tsunagi の /api/hooks/opencode に送る。
 * 依存を持たない素の ES Module（@opencode/plugin を import しなくても default export の形で読まれる）。
 * 送信先・タブIDは PTY の環境変数（TSUNAGI_API_BASE / TSUNAGI_SESSION_ID）から読む
 */
const PLUGIN_SOURCE = `// tsunagi が生成する OpenCode プラグイン（タブの状態通知）。手で編集しても tsunagi の起動後に上書きされる
const API_BASE = process.env.TSUNAGI_API_BASE;
const TAB_ID = process.env.TSUNAGI_SESSION_ID;
const SESSION_ID = TAB_ID ? (${opencodeSessionId.toString()})(TAB_ID) : undefined;
/** tsunagi が使うツールの入力だけ送る（write の本文などを毎回送らない） */
const EDIT_TOOLS = new Set(${JSON.stringify([...OPENCODE_EDIT_TOOLS])});

/** 状態遷移に使うイベント（それ以外は購読しない） */
const EVENT_TYPES = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'permission.asked',
  'permission.replied',
  // ユーザーへの質問（question ツール・MCP の入力要求）。回答・取り消しで閉じる
  'form.created',
  'form.replied',
  'form.cancelled',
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
/** 応答待ちの許可リクエスト・質問のID。1件でも残っていればタブは応答待ち */
const pendingRequests = new Set();

/** 応答待ちを足す（最初の 1 件で応答待ちにする） */
function addPending(id) {
  const first = pendingRequests.size === 0;
  pendingRequests.add(id);
  if (first) send('PermissionAsked');
}

/** 応答待ちを外す（全て応答されたら実行に戻る。拒否なら続けて中断のイベントが来る） */
function removePending(id) {
  if (pendingRequests.delete(id) && pendingRequests.size === 0) send('PermissionReplied');
}
/** 送信の順番を保つ（並列に送ると「応答済み」が「中断」より後に届き、状態がずれる） */
let sendQueue = Promise.resolve();

function send(name, extra) {
  if (!API_BASE || !TAB_ID) return;
  const body = JSON.stringify({ hook_event_name: name, session_title: sessionTitle, ...extra });
  sendQueue = sendQueue.then(() =>
    fetch(API_BASE + '/api/hooks/opencode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tsunagi-Tab-Id': TAB_ID },
      body,
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined)
  );
}

export default {
  id: 'tsunagi',
  async setup(ctx) {
    const controller = new AbortController();
    (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: EVENT_TYPES, signal: controller.signal })) {
          const data = event.data ?? {};
          // subagent（別セッション）の許可待ち・質問でもタブの作業は止まるため、セッションを問わない
          if (event.type === 'permission.asked') {
            addPending(data.id);
          } else if (event.type === 'permission.replied') {
            removePending(data.requestID);
          } else if (event.type === 'form.created') {
            if (data.form?.id) addPending(data.form.id);
          } else if (event.type === 'form.replied' || event.type === 'form.cancelled') {
            removePending(data.id);
          } else if (data.sessionID === SESSION_ID) {
            if (event.type === 'session.renamed') {
              if (typeof data.title === 'string') sessionTitle = data.title;
            } else if (SESSION_EVENTS[event.type]) {
              // ターンが終われば応答されなかった許可リクエストも残らない
              if (event.type !== 'session.execution.started') pendingRequests.clear();
              send(SESSION_EVENTS[event.type]);
            }
          }
        }
      } catch {
        // 終了時の abort
      }
    })();
    await ctx.tool.hook('execute.after', (event) => {
      if (event.status !== 'completed') return;
      const input = event.input ?? {};
      const toolInput =
        event.tool === 'todowrite'
          ? input
          : EDIT_TOOLS.has(event.tool)
            ? { path: input.path, filePath: input.filePath }
            : undefined;
      send('PostToolUse', { tool_name: event.tool, tool_input: toolInput, cwd: process.cwd() });
    });
    send('SessionStart');
    return () => controller.abort();
  },
};
`;

function pluginDir(): string {
  return path.join(getStateDir(), 'opencode-plugin');
}

/**
 * tsunagi の Space 管理の手順（skill の本文。計画のツールを todowrite に置き換えた OpenCode 向け）。プラグイン（TSUNAGI_PLUGIN_DIR）が無い
 * 開発環境などでは undefined
 */
async function findInstructionsFile(): Promise<string | undefined> {
  const file = pluginFilePath('..', '..', 'opencode', 'tsunagi-space.md');
  if (!file) return undefined;
  try {
    await access(file);
    return file;
  } catch {
    return undefined;
  }
}

/** プラグインと指示ファイルはサーバーの起動中に変わらないため、最初のタブの起動時に1回だけ用意する */
let instructionsFile: Promise<string | undefined> | undefined;
let pluginWritten: Promise<void> | undefined;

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
  const instructions = await (instructionsFile ??= findInstructionsFile());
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

const SIMPLE_EVENTS: Record<string, Exclude<NormalizedHookEvent['kind'], 'tool-post'>> = {
  SessionStart: 'session-start',
  ExecutionStarted: 'prompt',
  // 許可・質問の応答待ち
  PermissionAsked: 'permission',
  // 応答後は実行に戻る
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
    pluginWritten ??= writeFileAtomic(path.join(pluginDir(), 'index.js'), PLUGIN_SOURCE).catch(
      (error: unknown) => {
        pluginWritten = undefined; // 次の起動で書き直す
        throw error;
      }
    );
    await pluginWritten;
  },

  // --standalone: タブごとに別の設定（OPENCODE_CONFIG_CONTENT）を効かせるため、全タブで共有する
  // バックグラウンドサービスではなく専用のサーバーで動かす。
  // --auto: 明示的に拒否していない操作の許可を求めない（Claude / Codex のタブと揃える）
  async buildCommand(tabId) {
    return `opencode --standalone --auto --session ${shellQuote(opencodeSessionId(tabId))}`;
  },

  normalizeHook({ body, headers }) {
    const tabId = tabIdFromHeaders(headers);
    const {
      hook_event_name: eventName,
      tool_name: toolName,
      tool_input: input,
      cwd,
    } = body as OpencodeHookBody;
    if (!tabId || !eventName) return null;

    const kind = SIMPLE_EVENTS[eventName];
    if (kind) return { tabId, kind };

    if (eventName === 'PostToolUse') {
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
