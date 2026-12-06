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
  listTasks,
  getTask,
  createTask,
  updateTask,
  deleteTask,
  listRepos,
  ensureDefaultWorktree,
  renameTab,
  resolveTask,
  TaskServiceError,
  type TaskIdentifier,
} from '../lib/services/task-service.js';
import {
  SpaceServiceError,
  getSpace,
  resolveSpace,
  updateSpace,
  type SpaceIdentifier,
} from '../lib/services/space-service.js';
import { getTabOwner, type TabOwnerRef } from '../lib/repositories/tab.js';
import * as taskRepo from '../lib/repositories/task.js';
import * as spaceRepo from '../lib/repositories/space.js';

/** セッションIDをキーにしたtransportのMap */
const transports = new Map<string, StreamableHTTPServerTransport>();

interface FastifyWithIO extends FastifyInstance {
  io: SocketIOServer;
}

/** タスク指定パラメータの共通inputSchema */
const taskIdentifierProperties = {
  id: {
    type: 'string' as const,
    description: 'タスクID（パラメータ名は `id`、`taskId` ではない）',
  },
  session_id: {
    type: 'string' as const,
    description: 'セッションID（環境変数 TSUNAGI_SESSION_ID の値）。snake_case であることに注意',
  },
  cwd: { type: 'string' as const, description: '作業ディレクトリパス' },
};

/** status enum の共通定義 */
const STATUS_ENUM = ['backlog', 'planning', 'coding', 'reviewing', 'done'] as const;

/** status description（LLMバイアス対策の警告文言付き） */
const STATUS_DESCRIPTION =
  'ステータス。backlog → planning → coding → reviewing → done の順で遷移。' +
  '注意: `in_progress` / `completed` / `todo` は使用不可（エージェント組み込みの TODO 管理ツール（Claude Code の TaskUpdate、Codex の update_plan）の語彙と混同しないこと）。' +
  '実装中 = `coding`、完了 = `done`。';

/** typo 検出ヒント（schema validation が skip された場合のフォールバック） */
const TYPO_HINTS: Record<string, string> = {
  taskId: '`taskId` is not a valid parameter. Did you mean `id`?',
  task_id: '`task_id` is not a valid parameter. Did you mean `id`?',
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

/**
 * ファイルを開く先（Task / Space）を解決する。session_id はタブの持ち主、id は Task → Space の順、
 * cwd は worktree の Task だけ（Space は session_id / id で指定する）
 */
async function resolveFileTabOwner(identifier: TaskIdentifier): Promise<TabOwnerRef | null> {
  if (!identifier.id && !identifier.session_id && !identifier.cwd) {
    throw new TaskServiceError(
      'Identifier required: provide one of `id`, `session_id`, or `cwd`.',
      'IDENTIFIER_REQUIRED'
    );
  }
  if (identifier.id) {
    if (await taskRepo.getTask(identifier.id)) return { kind: 'task', id: identifier.id };
    const space = await spaceRepo.getSpace(identifier.id);
    return space && !space.deletedAt ? { kind: 'space', id: space.id } : null;
  }
  if (identifier.session_id) return getTabOwner(identifier.session_id);
  // cwd は worktree（Task）だけ。Space のタブは session_id で届く。
  // cwd から Space を推測すると、~ のような広い Space に tsunagi 外のセッションのタブが開くため
  const task = await resolveTask({ cwd: identifier.cwd });
  return task ? { kind: 'task', id: task.id } : null;
}

/** MCPサーバーインスタンスを作成して全toolsを登録する */
function createMcpServer(io?: SocketIOServer): Server {
  const server = new Server({ name: 'tsunagi', version: '1.0.0' }, { capabilities: { tools: {} } });

  // tools一覧
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'tsunagi_list_tasks',
        description:
          'タスク一覧を取得する（owner/repo/statusでフィルタ可）。statusは単一値または配列で指定可能。',
        inputSchema: {
          type: 'object',
          properties: {
            owner: { type: 'string', description: 'リポジトリオーナー' },
            repo: { type: 'string', description: 'リポジトリ名' },
            status: {
              oneOf: [
                {
                  type: 'string',
                  enum: [...STATUS_ENUM],
                },
                {
                  type: 'array',
                  items: {
                    type: 'string',
                    enum: [...STATUS_ENUM],
                  },
                },
              ],
              description:
                'ステータスフィルタ。単一値（例: "backlog"）または配列（例: ["backlog", "planning"]）で指定。' +
                '有効値: backlog / planning / coding / reviewing / done。' +
                '注意: `in_progress` / `completed` / `todo` は使用不可（エージェント組み込みの TODO 管理ツールの語彙）。',
            },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'tsunagi_get_task',
        description:
          'タスク詳細を取得する（tabs含む）。id, session_id, cwd のいずれか1つ以上でタスクを指定する（必須）。',
        inputSchema: {
          type: 'object',
          properties: {
            ...taskIdentifierProperties,
          },
          additionalProperties: false,
        },
      },
      {
        name: 'tsunagi_create_task',
        description:
          'タスクを作成する。worktree作成・初期タブ作成・Socket.IO通知を含むフル作成フロー。branchを省略するとtitleから自動生成される。worktree作成に失敗した場合（gitで不正なブランチ名等）はタスクは作成されない。',
        inputSchema: {
          type: 'object',
          required: ['owner', 'repo', 'title'],
          properties: {
            owner: { type: 'string', description: 'リポジトリオーナー' },
            repo: { type: 'string', description: 'リポジトリ名' },
            title: { type: 'string', description: 'タスクタイトル' },
            description: { type: 'string', description: 'タスク詳細説明' },
            branch: {
              type: 'string',
              description: 'ブランチ名（省略時はtitleから自動生成）',
            },
            baseBranch: {
              type: 'string',
              description: 'ベースブランチ名（省略時はdefault branch）',
            },
            effort: { type: 'number', description: '工数（時間）' },
            order: {
              type: 'number',
              description:
                '順序（指定位置に挿入、既存タスクは玉突きでずれる）。省略時は最上部（0）。明らかに優先度の低いタスクのみ、既存タスクの order を参考に指定する',
            },
            status: {
              type: 'string',
              enum: [...STATUS_ENUM],
              description: `初期ステータス（デフォルト: backlog）。${STATUS_DESCRIPTION}`,
            },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'tsunagi_update_task',
        description:
          'タスクを更新する。id, session_id, cwd のいずれか1つ以上でタスクを指定する（必須）。',
        inputSchema: {
          type: 'object',
          properties: {
            ...taskIdentifierProperties,
            title: { type: 'string', description: 'タスクタイトル' },
            description: { type: 'string', description: 'タスク詳細説明' },
            status: {
              type: 'string',
              enum: [...STATUS_ENUM],
              description: STATUS_DESCRIPTION,
            },
            effort: { type: 'number', description: '工数（時間）' },
            order: {
              type: 'number',
              description: '順序（指定位置に移動、既存タスクは玉突きでずれる）',
            },
            baseBranch: { type: 'string', description: 'ベースブランチ名' },
            pullRequestUrl: { type: 'string', description: 'Pull Request URL' },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'tsunagi_delete_task',
        description:
          'タスクを削除する（soft delete + worktree削除）。id, session_id, cwd のいずれか1つ以上でタスクを指定する（必須）。',
        inputSchema: {
          type: 'object',
          properties: {
            ...taskIdentifierProperties,
          },
          additionalProperties: false,
        },
      },
      {
        name: 'tsunagi_get_space',
        description:
          'Space（任意のディレクトリを起点にした作業単位。Task とは別物）を取得する。' +
          'Space のタブ（環境変数 TSUNAGI_OWNER_KIND=space）では task 系ツールではなくこちらを使う。' +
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
          'Space の title / description / status を更新する（Task の tsunagi_update_task に相当。branch・PR は無い）。' +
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
        name: 'tsunagi_list_repos',
        description: 'タスクが存在するリポジトリ一覧を取得する',
        inputSchema: {
          type: 'object',
          properties: {},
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
          'タスク / Space の詳細のタブ名を変更する。空文字で名前を外す（セッションタイトル由来の自動の名前、または既定表示に戻る）',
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
          'ファイルをタスク / Space の詳細の File Viewer タブで開き、ユーザーがエディタを開かずに確認できるようにする。' +
          '拡張子で viewer を選ぶ: Markdown（.md / .markdown。GFM・mermaid・タスクリストのチェック書き戻し）、' +
          '画像（.png / .jpg / .jpeg / .gif / .webp / .avif / .svg）、動画（.mp4 / .m4v / .webm / .mov）。' +
          'ファイルが更新されると表示も自動で更新される。同じファイルのタブがあれば再利用する。' +
          'ユーザーの表示中タブは切り替えず未読表示になる。' +
          'id, session_id, cwd のいずれか1つ以上でタスク（または Space）を指定する(必須)。session_id 推奨（Space は session_id か id。cwd はタスクの worktree のみ）。',
        inputSchema: {
          type: 'object',
          required: ['path'],
          properties: {
            path: {
              type: 'string',
              description: '開くファイルの絶対パス（worktree / Space のディレクトリ外も可）',
            },
            ...taskIdentifierProperties,
          },
        },
      },
      {
        name: 'tsunagi_open_markdown',
        description:
          '（tsunagi_open_file の旧名。Markdown 以外も開ける tsunagi_open_file を使う）' +
          'Markdown ファイル（手順書・チェックリスト等）をタスク詳細の Markdown Viewer タブで開く。' +
          'GFM のタスクリスト・mermaid・alert を表示でき、ユーザーがチェックした結果は元ファイルに書き戻される。' +
          '同じファイルのタブがあれば再利用する。ユーザーの表示中タブは切り替えず未読表示になる。' +
          'id, session_id, cwd のいずれか1つ以上でタスクを指定する(必須)。',
        inputSchema: {
          type: 'object',
          required: ['path'],
          properties: {
            path: {
              type: 'string',
              description: '開く Markdown ファイルの絶対パス（.md / .markdown）',
            },
            ...taskIdentifierProperties,
          },
        },
      },
      {
        name: 'tsunagi_ensure_default_worktree',
        description:
          'リポジトリのdefault branch worktreeを確保する（なければ作成、あれば最新化）。返却されたパスを使ってリポジトリの内容を読むことができる。',
        inputSchema: {
          type: 'object',
          required: ['owner', 'repo'],
          properties: {
            owner: { type: 'string', description: 'リポジトリオーナー' },
            repo: { type: 'string', description: 'リポジトリ名' },
          },
        },
      },
    ],
  }));

  // tool呼び出し
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      // タスクツールの typo 検出（schema validation が skip された場合のフォールバック）
      if (
        name === 'tsunagi_get_task' ||
        name === 'tsunagi_update_task' ||
        name === 'tsunagi_delete_task' ||
        name === 'tsunagi_create_task' ||
        name === 'tsunagi_get_space' ||
        name === 'tsunagi_update_space'
      ) {
        checkTypos(args as Record<string, unknown> | undefined);
      }

      switch (name) {
        case 'tsunagi_list_tasks': {
          const { owner, repo, status } = (args ?? {}) as {
            owner?: string;
            repo?: string;
            status?: string | string[];
          };
          type TaskStatus = import('@minimalcorp/tsunagi-shared').Task['status'];
          const tasks = await listTasks({
            owner,
            repo,
            status: status as TaskStatus | TaskStatus[] | undefined,
          });
          return { content: [{ type: 'text', text: JSON.stringify(tasks, null, 2) }] };
        }

        case 'tsunagi_get_task': {
          const task = await getTask(args as TaskIdentifier);
          return { content: [{ type: 'text', text: JSON.stringify(task, null, 2) }] };
        }

        case 'tsunagi_create_task': {
          const { owner, repo, title, description, effort, order, status, branch, baseBranch } =
            (args ?? {}) as {
              owner: string;
              repo: string;
              title: string;
              description?: string;
              effort?: number;
              order?: number;
              status?: string;
              branch?: string;
              baseBranch?: string;
            };
          const result = await createTask(
            {
              owner,
              repo,
              title,
              description,
              effort: effort !== undefined ? Number(effort) : undefined,
              order: order !== undefined ? Number(order) : undefined,
              status: status as import('@minimalcorp/tsunagi-shared').Task['status'] | undefined,
              branch,
              baseBranch,
            },
            { io }
          );
          return {
            content: [
              { type: 'text', text: JSON.stringify(result.task, null, 2) },
              ...result.warnings.map((warning) => ({ type: 'text', text: `Warning: ${warning}` })),
            ],
          };
        }

        case 'tsunagi_update_task': {
          const {
            id,
            session_id,
            cwd,
            title,
            description,
            status,
            effort,
            order,
            baseBranch,
            pullRequestUrl,
          } = (args ?? {}) as {
            id?: string;
            session_id?: string;
            cwd?: string;
            title?: string;
            description?: string;
            status?: string;
            effort?: number;
            order?: number;
            baseBranch?: string;
            pullRequestUrl?: string;
          };
          const updated = await updateTask(
            { id, session_id, cwd },
            {
              ...(title !== undefined ? { title } : {}),
              ...(description !== undefined ? { description } : {}),
              ...(status !== undefined
                ? { status: status as import('@minimalcorp/tsunagi-shared').Task['status'] }
                : {}),
              ...(effort !== undefined ? { effort: Number(effort) } : {}),
              ...(order !== undefined ? { order: Number(order) } : {}),
              ...(baseBranch !== undefined ? { baseBranch } : {}),
              ...(pullRequestUrl !== undefined ? { pullRequestUrl } : {}),
            },
            { io }
          );
          return { content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }] };
        }

        case 'tsunagi_delete_task': {
          const task = await deleteTask(args as TaskIdentifier, { io });
          return { content: [{ type: 'text', text: JSON.stringify(task ?? 'Task deleted') }] };
        }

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

        case 'tsunagi_list_repos': {
          const repos = await listRepos();
          return { content: [{ type: 'text', text: JSON.stringify(repos, null, 2) }] };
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
          const owner = await resolveFileTabOwner({ id, session_id, cwd });
          if (!owner) throw new TaskServiceError('Task or Space not found', 'TASK_NOT_FOUND');
          let result;
          try {
            result = await openFileTab(owner, filePath, { unread: true, io });
          } catch (error) {
            if (error instanceof LocalFileError) {
              return {
                content: [{ type: 'text', text: `Cannot open file: ${error.message}` }],
                isError: true,
              };
            }
            throw error;
          }
          if (!result) throw new TaskServiceError('Task or Space not found', 'TASK_NOT_FOUND');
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
                      owner.kind === 'task'
                        ? 'Opened in the task detail file viewer tab. Share viewerUrl with the user as well.'
                        : 'Opened in the Space detail file viewer tab. Share viewerUrl with the user as well.',
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case 'tsunagi_ensure_default_worktree': {
          const { owner, repo } = (args ?? {}) as { owner: string; repo: string };
          const result = await ensureDefaultWorktree(owner, repo);
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    worktreePath: result.worktreePath,
                    defaultBranch: result.defaultBranch,
                    message: `Default branch worktree ready at ${result.worktreePath}. You can read files from this path. Do NOT modify any files.`,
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
              error instanceof TaskServiceError || error instanceof SpaceServiceError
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
