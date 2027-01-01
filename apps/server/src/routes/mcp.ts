import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../lib/db.js';
import { LocalFileError, fileViewerUrl } from '../lib/local-file.js';
import { openFileTab } from '../lib/services/file-tab.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  SpaceServiceError,
  getSpace,
  updateSpace,
  type SpaceIdentifier,
} from '../lib/services/space-service.js';
import { TabServiceError, renameTab } from '../lib/services/tab-owner.js';

/** セッションIDをキーにしたtransportのMap */
const transports = new Map<string, StreamableHTTPServerTransport>();

interface FastifyWithIO extends FastifyInstance {
  io: SocketIOServer;
}

/** status enum の共通定義 */
const STATUS_ENUM = ['backlog', 'planning', 'coding', 'reviewing', 'done'] as const;

/** status description（LLMバイアス対策の警告文言付き） */
const STATUS_DESCRIPTION =
  'ステータス。backlog → planning → coding → reviewing → done の順で遷移。' +
  '注意: `in_progress` / `completed` / `todo` は使用不可（エージェント組み込みの TODO 管理ツール（Claude Code の TaskUpdate、Codex の update_plan）の語彙と混同しないこと）。' +
  '実装中 = `coding`、完了 = `done`。';

/** typo 検出ヒント（schema validation が skip された場合のフォールバック） */
const TYPO_HINTS: Record<string, string> = {
  spaceId: '`spaceId` is not a valid parameter. Did you mean `id`?',
  space_id: '`space_id` is not a valid parameter. Did you mean `id`?',
  sessionId: '`sessionId` is not a valid parameter. Did you mean `session_id`?',
  cwdPath: '`cwdPath` is not a valid parameter. Did you mean `cwd`?',
  workingDirectory: '`workingDirectory` is not a valid parameter. Did you mean `cwd`?',
};

function checkTypos(args: Record<string, unknown> | undefined): void {
  if (!args) return;
  const hints: string[] = [];
  for (const key of Object.keys(args)) {
    if (TYPO_HINTS[key]) hints.push(TYPO_HINTS[key]);
  }
  if (hints.length > 0) {
    throw new Error(hints.join('\n'));
  }
}

/** Space 指定パラメータの共通inputSchema */
const spaceIdentifierProperties = {
  id: {
    type: 'string' as const,
    description: 'Space ID（パラメータ名は `id`、`spaceId` ではない）',
  },
  session_id: {
    type: 'string' as const,
    description: 'セッションID（環境変数 TSUNAGI_SESSION_ID の値）。snake_case であることに注意',
  },
  cwd: { type: 'string' as const, description: '作業ディレクトリパス（Space のディレクトリ配下）' },
};

/** MCPサーバーインスタンスを作成して全toolsを登録する */
function createMcpServer(io?: SocketIOServer): Server {
  const server = new Server({ name: 'tsunagi', version: '1.0.0' }, { capabilities: { tools: {} } });

  // tools一覧
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'tsunagi_get_space',
        description:
          'Space（任意のディレクトリを起点にした作業単位）を取得する。' +
          'id, session_id, cwd のいずれか1つ以上で Space を指定する（必須）。',
        inputSchema: {
          type: 'object',
          properties: { ...spaceIdentifierProperties },
          additionalProperties: false,
        },
      },
      {
        name: 'tsunagi_update_space',
        description:
          'Space の title / description / status を更新する。' +
          'id, session_id, cwd のいずれか1つ以上で Space を指定する（必須）。',
        inputSchema: {
          type: 'object',
          properties: {
            ...spaceIdentifierProperties,
            title: { type: 'string', description: 'Space のタイトル' },
            description: { type: 'string', description: 'Space の詳細説明（計画など）' },
            status: {
              type: 'string',
              enum: [...STATUS_ENUM],
              description: STATUS_DESCRIPTION,
            },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'tsunagi_get_tab_todos',
        description: '指定タブのTodo進捗を取得する（DBから）',
        inputSchema: {
          type: 'object',
          required: ['tabId'],
          properties: {
            tabId: { type: 'string', description: 'タブID（= session_id）' },
          },
        },
      },
      {
        name: 'tsunagi_rename_tab',
        description:
          'Space の詳細のタブ名を変更する。空文字で名前を外す（セッションタイトル由来の自動の名前、または既定表示に戻る）',
        inputSchema: {
          type: 'object',
          required: ['tabId', 'name'],
          properties: {
            tabId: {
              type: 'string',
              description: 'タブID（= session_id。環境変数 TSUNAGI_SESSION_ID の値）',
            },
            name: { type: 'string', description: 'タブ名（最大50文字）。空文字で名前を外す' },
          },
        },
      },
      {
        name: 'tsunagi_open_file',
        description:
          'ファイルを Space の詳細の File Viewer タブで開き、ユーザーがエディタを開かずに確認できるようにする。' +
          '拡張子で viewer を選ぶ: Markdown（.md / .markdown。GFM・mermaid・タスクリストのチェック書き戻し）、' +
          '画像（.png / .jpg / .jpeg / .gif / .webp / .avif / .svg）、動画（.mp4 / .m4v / .webm / .mov）。' +
          'ファイルが更新されると表示も自動で更新される。同じファイルのタブがあれば再利用する。' +
          'ユーザーの表示中タブは切り替えず未読表示になる。' +
          'id, session_id, cwd のいずれか1つ以上で Space を指定する(必須)。session_id 推奨。',
        inputSchema: {
          type: 'object',
          required: ['path'],
          properties: {
            path: {
              type: 'string',
              description: '開くファイルの絶対パス（Space のディレクトリ外も可）',
            },
            ...spaceIdentifierProperties,
          },
        },
      },
      {
        name: 'tsunagi_open_markdown',
        description:
          '（tsunagi_open_file の旧名。Markdown 以外も開ける tsunagi_open_file を使う）' +
          'Markdown ファイル（手順書・チェックリスト等）を Space の詳細の Markdown Viewer タブで開く。' +
          'GFM のタスクリスト・mermaid・alert を表示でき、ユーザーがチェックした結果は元ファイルに書き戻される。' +
          '同じファイルのタブがあれば再利用する。ユーザーの表示中タブは切り替えず未読表示になる。' +
          'id, session_id, cwd のいずれか1つ以上で Space を指定する(必須)。',
        inputSchema: {
          type: 'object',
          required: ['path'],
          properties: {
            path: {
              type: 'string',
              description: '開く Markdown ファイルの絶対パス（.md / .markdown）',
            },
            ...spaceIdentifierProperties,
          },
        },
      },
    ],
  }));

  // tool呼び出し
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      // typo 検出（schema validation が skip された場合のフォールバック）
      if (name === 'tsunagi_get_space' || name === 'tsunagi_update_space') {
        checkTypos(args as Record<string, unknown> | undefined);
      }

      switch (name) {
        case 'tsunagi_get_space': {
          const space = await getSpace(args as SpaceIdentifier);
          return { content: [{ type: 'text', text: JSON.stringify(space, null, 2) }] };
        }

        case 'tsunagi_update_space': {
          const { id, session_id, cwd, title, description, status } = (args ?? {}) as {
            id?: string;
            session_id?: string;
            cwd?: string;
            title?: string;
            description?: string;
            status?: string;
          };
          const updated = await updateSpace(
            { id, session_id, cwd },
            { title, description, status },
            { io }
          );
          return { content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }] };
        }

        case 'tsunagi_get_tab_todos': {
          const { tabId } = (args ?? {}) as { tabId: string };
          try {
            const tab = await prisma.tab.findUnique({ where: { tabId } });
            if (!tab) {
              return {
                content: [{ type: 'text', text: JSON.stringify({ tabId, todos: [] }, null, 2) }],
              };
            }
            const todos = JSON.parse(tab.todos ?? '[]') as unknown[];
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ tabId, todos }, null, 2),
                },
              ],
            };
          } catch {
            return {
              content: [{ type: 'text', text: JSON.stringify({ tabId, todos: [] }, null, 2) }],
            };
          }
        }

        case 'tsunagi_rename_tab': {
          const { tabId, name } = (args ?? {}) as { tabId?: unknown; name?: unknown };
          if (typeof tabId !== 'string' || !tabId) {
            return { content: [{ type: 'text', text: 'tabId is required' }], isError: true };
          }
          const tab = await renameTab(tabId, name, { io });
          return { content: [{ type: 'text', text: JSON.stringify(tab, null, 2) }] };
        }

        case 'tsunagi_open_file':
        case 'tsunagi_open_markdown': {
          checkTypos(args as Record<string, unknown> | undefined);
          const {
            path: filePath,
            id,
            session_id,
            cwd,
          } = (args ?? {}) as {
            path?: string;
            id?: string;
            session_id?: string;
            cwd?: string;
          };
          const space = await getSpace({ id, session_id, cwd });
          let result;
          try {
            result = await openFileTab({ kind: 'space', id: space.id }, filePath, {
              unread: true,
              io,
            });
          } catch (error) {
            if (error instanceof LocalFileError) {
              return {
                content: [{ type: 'text', text: `Cannot open file: ${error.message}` }],
                isError: true,
              };
            }
            throw error;
          }
          if (!result) throw new SpaceServiceError('Space not found', 'SPACE_NOT_FOUND');
          const realPath = result.tab.filePath ?? '';
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    tabId: result.tab.tab_id,
                    reused: result.reused,
                    path: realPath,
                    viewerUrl: fileViewerUrl(realPath),
                    message:
                      'Opened in the Space detail file viewer tab. Share viewerUrl with the user as well.',
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        default:
          return {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true,
          };
      }
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text:
              error instanceof SpaceServiceError || error instanceof TabServiceError
                ? error.message
                : String(error),
          },
        ],
        isError: true,
      };
    }
  });

  return server;
}

export async function mcpRoutes(fastify: FastifyInstance) {
  const io = (fastify as FastifyWithIO).io;

  // POST /mcp - セッション初期化またはメッセージ処理
  fastify.post('/mcp', async (request: FastifyRequest, reply: FastifyReply) => {
    const sessionId = (request.headers as Record<string, string>)['mcp-session-id'];

    if (sessionId) {
      // 既存セッション: ルーティング
      const transport = transports.get(sessionId);
      if (!transport) {
        return reply.status(404).send({ error: `Session not found: ${sessionId}` });
      }
      await reply.hijack();
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } else {
      // 新規セッション初期化
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          transports.set(id, transport);
        },
        onsessionclosed: (id) => {
          transports.delete(id);
        },
      });
      const server = createMcpServer(io);
      await server.connect(transport);
      await reply.hijack();
      await transport.handleRequest(request.raw, reply.raw, request.body);
    }
  });

  // GET /mcp - SSEストリーム（既存セッション用）
  fastify.get('/mcp', async (request: FastifyRequest, reply: FastifyReply) => {
    const sessionId = (request.headers as Record<string, string>)['mcp-session-id'];
    if (!sessionId || !transports.has(sessionId)) {
      return reply.status(400).send({ error: 'Invalid or missing mcp-session-id header' });
    }
    const transport = transports.get(sessionId)!;
    await reply.hijack();
    await transport.handleRequest(request.raw, reply.raw);
  });

  // DELETE /mcp - セッション終了
  fastify.delete('/mcp', async (request: FastifyRequest, reply: FastifyReply) => {
    const sessionId = (request.headers as Record<string, string>)['mcp-session-id'];
    if (!sessionId || !transports.has(sessionId)) {
      return reply.status(400).send({ error: 'Invalid or missing mcp-session-id header' });
    }
    const transport = transports.get(sessionId)!;
    await reply.hijack();
    await transport.handleRequest(request.raw, reply.raw);
  });
}
