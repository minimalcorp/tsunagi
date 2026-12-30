import type { FastifyInstance } from 'fastify';
import type { Server as SocketIOServer } from 'socket.io';
import type { AgentNotifyEvent, AgentNotifyKind } from '@minimalcorp/tsunagi-shared';
import { prisma } from '../lib/db.js';
import { parseTodos } from '../lib/tab-todos.js';
import {
  getAgent,
  type AgentAdapter,
  type HookRequest,
  type NormalizedHookEvent,
} from '../lib/agents/index.js';
import { TAB_NAME_MAX_LENGTH, setTabAutoName } from '../lib/repositories/tab.js';
import { recordEditedFiles } from '../lib/repositories/edited-files.js';
import { emitTabsChanged } from '../lib/services/tab-owner.js';
import { locateInHub } from '../lib/hub.js';
import { scheduleHubRefresh } from '../lib/hub-agents.js';

interface FastifyWithIO extends FastifyInstance {
  io: SocketIOServer;
}

// 受信したhookイベントをメモリに保持（確認用）
export interface HookEvent {
  receivedAt: string;
  agent: string;
  event?: string;
  tabId?: string;
  raw: Record<string, unknown>;
}

export const hookEvents: HookEvent[] = [];

/**
 * status から未読フラグを導出する。
 * 完了(success/error)で未読を立て、再実行・セッション終了で落とす。
 * web 側 (apps/web/src/lib/agent-status.ts の unreadForStatus) と同じルール。
 */
function unreadForStatus(status: string): boolean | undefined {
  switch (status) {
    case 'success':
    case 'error':
      return true;
    case 'running':
    case 'idle':
      return false;
    default:
      // waiting 等は未読状態を変えない
      return undefined;
  }
}

/** キーごとに fn を受け取った順に 1 つずつ実行する（前の fn の失敗は次に影響しない） */
function serializeByKey<T>(
  queues: Map<string, Promise<unknown>>,
  key: string,
  fn: () => Promise<T>
): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const settled = next.catch(() => undefined);
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return next;
}

/**
 * セッションごとに todos の読み書きを直列化する。
 * TaskUpdate 等は並列実行されうるため、read-modify-write が重なると更新が失われる
 */
const todosQueues = new Map<string, Promise<unknown>>();

function withTodosLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  return serializeByKey(todosQueues, sessionId, fn);
}

/** DB上のタブの todos を読む（タブが無ければ空） */
async function loadTabTodos(sessionId: string) {
  try {
    const tab = await prisma.tab.findFirst({
      where: { tabId: sessionId },
      select: { todos: true },
    });
    return parseTodos(tab?.todos);
  } catch (err) {
    console.warn(`[hooks] Failed to load tab todos from DB:`, err);
    return [];
  }
}

/** DBでタブのステータス（+ todos / 未読フラグ）を直接更新する */
async function updateTabStatus(
  sessionId: string,
  status: string,
  todos?: unknown[]
): Promise<{ count: number }> {
  try {
    const unread = unreadForStatus(status);
    const result = await prisma.tab.updateMany({
      where: { tabId: sessionId },
      data: {
        status,
        ...(todos !== undefined && { todos: JSON.stringify(todos) }),
        ...(unread !== undefined && { unread }),
      },
    });
    return { count: result.count };
  } catch (err) {
    console.warn(`[hooks] Failed to update tab status in DB:`, err);
    return { count: 0 };
  }
}

/** 通知を出すイベントと通知の種類（エージェントを問わず、正規化したイベントで決める） */
const NOTIFY_KINDS: Partial<Record<NormalizedHookEvent['kind'], AgentNotifyKind>> = {
  stop: 'success',
  'stop-failure': 'error',
  permission: 'question',
};

/**
 * 通知（デスクトップ通知など）の元になるイベントを全クライアントへ配信する。
 * どの画面を開いていても受け取れるよう room に限らない。表示するかは各クライアントの設定で決める
 */
async function emitAgentNotify(
  io: SocketIOServer,
  tabId: string,
  kind: AgentNotifyKind
): Promise<void> {
  const tab = await prisma.tab.findUnique({
    where: { tabId },
    select: {
      name: true,
      autoName: true,
      task: { select: { id: true, title: true, owner: true, repo: true, deletedAt: true } },
      space: { select: { id: true, title: true, path: true, deletedAt: true } },
    },
  });
  if (!tab) return;
  const base = { kind, tabId, tabName: tab.name ?? tab.autoName };
  // タブの持ち主は Task / Space のどちらか一方。削除済みの持ち主のタブは通知しない
  let payload: AgentNotifyEvent;
  if (tab.task) {
    if (tab.task.deletedAt) return;
    const { id, title, owner, repo } = tab.task;
    payload = { ...base, ownerKind: 'task', taskId: id, taskTitle: title, owner, repo };
  } else if (tab.space) {
    if (tab.space.deletedAt) return;
    const { id, title, path } = tab.space;
    payload = { ...base, ownerKind: 'space', spaceId: id, spaceTitle: title, path };
  } else {
    return;
  }
  io.emit('agent-notify', payload);
}

/** 正規化した hook イベントでタブの状態を更新し、購読中のクライアントに通知する */
async function applyHookEvent(
  fastify: FastifyInstance,
  io: SocketIOServer,
  event: NormalizedHookEvent
): Promise<void> {
  const { tabId } = event;
  const room = `tab:${tabId}`;
  const setStatus = async (status: string, emitted: string = status) => {
    await updateTabStatus(tabId, status);
    io.to(room).emit('status-changed', { sessionId: tabId, status: emitted });
  };

  switch (event.kind) {
    case 'session-start':
      // エージェントが起動しただけ（まだプロンプト処理していない）→ idleのまま通知のみ。
      // タブIDと別のセッションIDを振るエージェント（Codex）は、次回の resume 用に保存する
      if (event.agentSessionId) {
        await prisma.tab
          .updateMany({ where: { tabId }, data: { agentSessionId: event.agentSessionId } })
          .catch((err: unknown) =>
            fastify.log.warn(err, '[hooks] Failed to save agent session id')
          );
      }
      io.to(room).emit('status-changed', { sessionId: tabId, status: 'idle' });
      break;

    case 'prompt':
      // プロンプト送信開始 → running
      await setStatus('running');
      break;

    case 'permission':
      // ツール実行許可待ち → waiting
      await setStatus('waiting');
      break;

    case 'tool-post': {
      // ツール実行完了（許可待ち後のAllow含む）→ runningに戻す。todos を更新するツールなら todos も更新する
      const { applyTodos } = event;
      const todosUpdated =
        applyTodos !== undefined &&
        (await withTodosLock(tabId, async () => {
          const todos = applyTodos(await loadTabTodos(tabId));
          if (!todos) {
            fastify.log.debug(
              { tabId, tool: event.toolName },
              '[hooks] todo tool ignored (unknown task or unexpected payload)'
            );
            return false;
          }
          const { count } = await updateTabStatus(tabId, 'running', todos);
          fastify.log.info(
            { tabId, tool: event.toolName, todosCount: todos.length, updatedTabCount: count },
            '[hooks] todos updated'
          );
          io.to(room).emit('todos-updated', { sessionId: tabId, todos });
          return true;
        }));
      if (!todosUpdated) {
        await updateTabStatus(tabId, 'running');
      }
      if (event.editedPaths) {
        // File Viewer の「編集したファイル」一覧用。失敗してもステータス更新には影響させない
        await recordEditedFiles(tabId, event.editedPaths).catch((err: unknown) =>
          fastify.log.warn(err, '[hooks] Failed to record edited files')
        );
      }
      io.to(room).emit('status-changed', { sessionId: tabId, status: 'running' });
      break;
    }

    case 'stop':
      // 正常完了 → success
      await setStatus('success');
      break;

    case 'stop-failure':
      // APIエラーでターン終了 → error
      // todos は残す（エージェント側の進捗はセッションに永続化され、resume 後も続きから使われる）
      await setStatus('error', 'failure');
      break;

    case 'interrupt':
    case 'session-end':
      // 中断・セッション終了 → idle（todos は stop-failure と同じ理由で残す）
      await setStatus('idle');
      break;
  }
}

/** セッションタイトルを読み直すイベント（ターンの終わり） */
const TITLE_REFRESH_KINDS = new Set<NormalizedHookEvent['kind']>([
  'stop',
  'stop-failure',
  'session-end',
]);

/**
 * エージェントのセッションタイトルをタブの自動の名前として保存し、変化したら他の画面に通知する。
 * 失敗してもステータス更新には影響させない
 */
async function refreshTabAutoName(
  fastify: FastifyInstance,
  io: SocketIOServer,
  adapter: AgentAdapter,
  request: HookRequest,
  tabId: string
): Promise<void> {
  try {
    const title = await adapter.readSessionTitle?.(request);
    if (!title) return;
    // 名前の変化はタブの持ち主（Task / Space）の画面へ通知する（task:* / space:* を分ける）
    const owner = await setTabAutoName(
      tabId,
      Array.from(title).slice(0, TAB_NAME_MAX_LENGTH).join('')
    );
    if (owner) await emitTabsChanged(owner, io);
  } catch (err) {
    fastify.log.warn(err, '[hooks] Failed to refresh tab auto name');
  }
}

export async function hooksRoutes(fastify: FastifyInstance) {
  const io = (fastify as FastifyWithIO).io;

  /**
   * タブの状態を更新し、通知の対象なら通知イベントを配信する。
   * 通知の配信は待たない（hook の応答を遅らせない）
   */
  const dispatchEvent = async (event: NormalizedHookEvent) => {
    await applyHookEvent(fastify, io, event);
    const notifyKind = NOTIFY_KINDS[event.kind];
    if (notifyKind) {
      void emitAgentNotify(io, event.tabId, notifyKind).catch((err: unknown) =>
        fastify.log.warn(err, '[hooks] Failed to emit agent notification')
      );
    }
  };

  /** タブごとに、受け取った順に反映する（見張りで見つけたイベントと hook の順番が入れ替わらないように） */
  const dispatchQueues = new Map<string, Promise<unknown>>();
  const enqueueDispatch = (event: NormalizedHookEvent): Promise<void> =>
    serializeByKey(dispatchQueues, event.tabId, () => dispatchEvent(event));

  // POST /hooks/hub - 会社（Orgs）のセッションからの hook 受信（tsunagi-hub-plugin）。
  // タブを持たないため状態は保存せず、返事待ちの数を数え直して通知だけ配信する
  fastify.post<{ Body: Record<string, unknown> }>('/hooks/hub', async (request, reply) => {
    const body = request.body ?? {};
    const event = getAgent('claude')?.normalizeHook({ body, headers: request.headers });
    scheduleHubRefresh();
    const kind = event && NOTIFY_KINDS[event.kind];
    const place = typeof body.cwd === 'string' ? await locateInHub(body.cwd) : null;
    if (event && kind && place) {
      const payload: AgentNotifyEvent = {
        kind,
        ownerKind: 'org',
        ...place,
        tabId: event.tabId,
        tabName: null,
      };
      io.emit('agent-notify', payload);
    }
    return reply.status(200).send({ ok: true });
  });

  // POST /hooks/:agent - エージェント CLI からの hook 受信
  fastify.post<{ Params: { agent: string }; Body: Record<string, unknown> }>(
    '/hooks/:agent',
    async (request, reply) => {
      const adapter = getAgent(request.params.agent);
      if (!adapter) return reply.status(404).send({ error: 'Unknown agent' });

      const body = request.body ?? {};
      const hookRequest: HookRequest = { body, headers: request.headers };
      const event = adapter.normalizeHook(hookRequest);
      const eventName = typeof body.hook_event_name === 'string' ? body.hook_event_name : undefined;
      fastify.log.info(
        { agent: adapter.id, eventName, tabId: event?.tabId },
        'Agent hook received'
      );

      // メモリに記録（確認用）
      hookEvents.push({
        receivedAt: new Date().toISOString(),
        agent: adapter.id,
        event: eventName,
        tabId: event?.tabId,
        raw: body,
      });
      // 最新100件のみ保持
      if (hookEvents.length > 100) hookEvents.splice(0, hookEvents.length - 100);

      if (event) {
        // hook では届かないターンの終わり（Codex のエラー）は、見張って見つけたときに同じ処理をする。
        // 前のターンの終わりが見つかればこのイベントより先に反映するため、見張りの更新を先に行う
        adapter.watchTurn?.(hookRequest, event, (found) => {
          fastify.log.info(
            { agent: adapter.id, kind: found.kind, tabId: found.tabId },
            'Agent turn end detected outside hooks'
          );
          void enqueueDispatch(found).catch((err: unknown) =>
            fastify.log.warn(err, '[hooks] Failed to apply detected event')
          );
        });
        await enqueueDispatch(event);
        // ファイル読み込みで hook の応答（エージェント側の待ち）を遅らせないよう待たない
        if (TITLE_REFRESH_KINDS.has(event.kind)) {
          void refreshTabAutoName(fastify, io, adapter, hookRequest, event.tabId);
        }
      } else {
        fastify.log.debug({ agent: adapter.id, eventName }, 'Unhandled hook event');
      }
      return reply.status(200).send({ ok: true });
    }
  );

  // GET /hooks/events - 受信済みhookイベント一覧（確認用）
  fastify.get('/hooks/events', async () => {
    return { events: hookEvents };
  });
}
