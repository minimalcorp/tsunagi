import type { FastifyInstance } from 'fastify';
import type { Server as SocketIOServer } from 'socket.io';
import type { TabMode } from '@minimalcorp/tsunagi-shared';
import { isShellForeground, ptyManager } from '../pty-manager.js';
import { prisma } from '../lib/db.js';
import { getAgentForMode } from '../lib/agents/index.js';
import { LOGIN_SESSION_PREFIX } from '../lib/agent-profiles.js';
import {
  PtyLaunchError,
  prepareAgentLaunchForSession,
  resolvePtyLaunch,
  startPtySession,
} from '../lib/pty-launch.js';
import { getTabOwner } from '../lib/repositories/tab.js';
import { withOwnerLock } from '../lib/owner-lock.js';
import { isStaleOrgSession, orgOfSession, startOrgSession } from '../lib/org-terminal.js';
import { getEnvPending, initPtyEnvSync, respawnSessionNow } from '../lib/pty-env-sync.js';

interface FastifyWithIO extends FastifyInstance {
  io: SocketIOServer;
}

interface CreateSessionBody {
  cwd?: string;
  env?: Record<string, string>;
  /** 指定した場合そのIDをセッションIDとして使用する（tab_idと一致させる） */
  sessionId?: string;
  /**
   * PTY起動後にシェルへ書き込むコマンド文字列。
   * 例: "claude --session-id <uuid>\n"
   * 末尾に \n がない場合は自動付加する。
   */
  command?: string;
  /**
   * true なら PTY 起動後にタブの mode のエージェントを起動する。コマンドは mode に応じてサーバーで組み立てる。
   * command より優先する。
   */
  agent?: boolean;
  /** agent の旧名（互換のため残す） */
  claude?: boolean;
}

export async function terminalRoutes(fastify: FastifyInstance) {
  const io = (fastify as FastifyWithIO).io;
  // 作成中のセッション（sessionId → 作成処理）。存在確認から PTY 作成までの間に await を挟むため、
  // 同じ sessionId の作成要求が並行すると両方が存在確認を通過し、後発が "Session already exists" で
  // 失敗する（開発時の StrictMode による effect の二重実行で必ず起きる）。後発は作成中の処理を待って
  // 再利用として返す。
  const pendingCreations = new Map<string, Promise<void>>();
  initPtyEnvSync(io);

  // socket.io イベントハンドラ
  io.on('connection', (socket) => {
    let boundSessionId: string | null = null;
    let dataHandlerDispose: (() => void) | null = null;
    /** join の世代。スナップショットを待つ間に join し直した場合、古いスナップショットを送らないために使う */
    let joinGeneration = 0;
    let exitHandlerDispose: (() => void) | null = null;

    // join: roomに参加する。
    // - mode='terminal': PTY の入出力を接続する。TerminalView 用。明示指定が必須。
    // - mode='subscribe'（既定。mode 省略・不明値もここに含む）: status-changed /
    //   todos-updated のブロードキャスト受信のみ。PTY IO は接続しない。
    //   タスク一覧 / プランナーの購読 hook 用。PTY が未起動でも参加できる。
    socket.on('join', ({ room, mode }: { room: string; mode?: 'terminal' | 'subscribe' }) => {
      const sessionId = room.startsWith('tab:') ? room.slice(4) : room;

      // PTY バインドは mode==='terminal' を明示した socket のみ。
      // mode 省略・不明な値はすべて購読扱いにし、PTY IO を絶対に接続しない。
      // （購読 hook の join が mode 省略で誤って PTY バインドし、input/onData/exit
      //   ハンドラ登録や GC 干渉で入力多重化を招く事故を構造的に防ぐ）
      // 購読のみ: room メンバーシップだけ付与して終了。boundSessionId もセットしない
      // （disconnect 時に他人のセッションへ GC を仕掛けないため）。
      if (mode !== 'terminal') {
        socket.join(room);
        return;
      }

      // 別セッションへ join し直した場合は、前のセッションのサイズ登録を外す
      if (boundSessionId && boundSessionId !== sessionId) {
        ptyManager.removeTerminalSocket(boundSessionId, socket.id);
      }
      boundSessionId = sessionId;

      const session = ptyManager.getSession(sessionId);
      if (!session) {
        socket.emit('error', { message: `Session not found: ${sessionId}` });
        return;
      }

      // 同一 socket が複数回 join した場合に、前回登録した PTY ハンドラ・input/resize
      // リスナーを必ず解放してから張り直す。これを怠ると ptyProcess.onData が多重登録され
      // 出力が多重 emit され、input ハンドラの多重化で 1 入力が複数回 PTY へ書き込まれる。
      dataHandlerDispose?.();
      exitHandlerDispose?.();
      dataHandlerDispose = null;
      exitHandlerDispose = null;
      socket.removeAllListeners('resize');
      socket.removeAllListeners('claim');
      socket.removeAllListeners('input');

      socket.join(room);
      // 環境変数の変更が未反映ならクライアントに伝える（反映待ちバッジ）
      socket.emit('env-pending', { sessionId, pending: getEnvPending(sessionId) });

      // 接続確立 → GCタイマーをキャンセル
      ptyManager.cancelGc(sessionId);

      // この socket を PTY の所有者(active socket)にする。input の書き込みは所有者の
      // socket からのみ許可し（下記 input ハンドラのゲート参照）、複数 socket が同一 PTY に
      // バインドしても 1 キーストロークが多重書き込みされないことを構造的に保証する。
      const prevOwner = ptyManager.getActiveSocket(sessionId);
      if (prevOwner && prevOwner !== socket.id) {
        console.log(
          `[terminal] session ${sessionId}: owner ${prevOwner} -> ${socket.id} (previous terminal socket still bound)`
        );
      }
      ptyManager.setActiveSocket(sessionId, socket.id);

      const { pty: ptyProcess } = session;
      const isReused = session.hasOutput;
      const generation = ++joinGeneration;

      // PTY出力 → このsocketのみに送信（io.to(room)だと同一PTYに複数socket接続時に重複するため）。
      // 画面復元（replay）を送るまでは溜めておく（replay より先に届くと、replay 前のクリアで消える）。
      // reused の場合はさらに、クライアントが replay を書き終えて最初の resize を送るまで溜める。
      let replaySent = false;
      let initialResizeHandled = !isReused;
      const pendingOutput: string[] = [];
      const flushPendingOutput = () => {
        if (!replaySent || !initialResizeHandled || pendingOutput.length === 0) return;
        const flushed = pendingOutput.join('');
        pendingOutput.length = 0;
        socket.emit('output', { data: flushed });
      };
      const dataHandler = ptyProcess.onData((data: string) => {
        if (!replaySent || !initialResizeHandled) {
          pendingOutput.push(data);
          return;
        }
        socket.emit('output', { data });
      });
      dataHandlerDispose = () => dataHandler.dispose();

      // 画面復元: headless xterm に保持している端末の現在の状態を送る。初回接続・再接続を問わず
      // join のたびに送る。クライアントは画面をクリアし、xterm をスナップショットのサイズにして書き込み、
      // 実サイズへ fit して resize を送る（サイズが変わっていれば SIGWINCH で描き直される）。
      // スナップショットは「この時点までの出力」を反映したもので、以降の出力は上の dataHandler が送る
      // （PtyManager の onData は dataHandler より先に登録されているため、取りこぼしも重複も無い）。
      // スナップショットは端末クエリ（ESC[6n / ESC[c 等）を含まないため、クライアントの xterm が
      // 応答を PTY へ注入することもない。
      void session.mirror.snapshot().then((snapshot) => {
        // 待っている間に同じ socket が join し直していれば、古いスナップショットは送らない
        if (generation !== joinGeneration) return;
        socket.emit('replay', { snapshot });
        replaySent = true;
        flushPendingOutput();
      });

      // PTYプロセス終了 → room全体に通知（全接続クライアントに終了を伝える）+ セッション削除
      const exitHandler = ptyProcess.onExit(({ exitCode }: { exitCode: number }) => {
        // 環境変数の反映のための作り直し（pty-env-sync）。新しい PTY が同じ sessionId で
        // 既に動いているため、終了扱い・セッション削除はしない
        if (session.respawning) return;
        io.to(room).emit('exit', { exitCode });
        // Ctrl+C等でClaudeが強制終了した場合にagentStatusをidleにリセット
        // todos は残す（Claude 側の Task はセッションに永続化され、--resume 後も続きから使われる）
        io.to(room).emit('status-changed', { sessionId, status: 'idle' });
        prisma.tab
          .updateMany({
            where: { tabId: sessionId },
            data: { status: 'idle' },
          })
          .catch(() => {
            /* DB更新失敗は無視 */
          });
        ptyManager.deleteSession(sessionId);
      });
      exitHandlerDispose = () => exitHandler.dispose();

      // resize イベント: この socket のサイズを記録し、所有者 socket の場合のみ PTY へ反映する。
      // 同一タスクを複数ウィンドウで開いた場合に、フォアグラウンドでない側のサイズで
      // PTY が変わり Claude の表示幅がずれるのを防ぐ（所有者の切り替えは claim で行う）。
      socket.on(
        'resize',
        ({ sessionId: sid, cols, rows }: { sessionId: string; cols: number; rows: number }) => {
          if (sid !== sessionId) return;
          ptyManager.setTerminalSize(sessionId, socket.id, { cols, rows });
          if (ptyManager.getActiveSocket(sessionId) === socket.id) {
            ptyManager.resizePty(session, { cols, rows });
          }

          // reused時: 初回 resize 後にバッファリングしていた出力をフラッシュ
          if (!initialResizeHandled) {
            initialResizeHandled = true;
            flushPendingOutput();
          }
        }
      );

      // claim イベント: フォアグラウンドになった socket が所有者になり、PTY を自分のサイズに合わせる。
      // サイズが変われば SIGWINCH で Claude が描き直す。
      socket.on(
        'claim',
        ({ sessionId: sid, cols, rows }: { sessionId: string; cols: number; rows: number }) => {
          if (sid !== sessionId) return;
          ptyManager.setTerminalSize(sessionId, socket.id, { cols, rows });
          ptyManager.setActiveSocket(sessionId, socket.id);
          ptyManager.resizePty(session, { cols, rows });
        }
      );

      // input イベント: 所有者 socket からの入力のみ PTY へ書き込む。
      // ゾンビ/非所有 socket（再接続前の旧 socket・誤バインド socket 等）からの重複 input は
      // 破棄し、1 キーストロークの多重書き込み（例: /clear が連続入力される）を防ぐ。
      socket.on('input', ({ sessionId: sid, data }: { sessionId: string; data: string }) => {
        if (sid !== sessionId) return;
        if (ptyManager.getActiveSocket(sessionId) !== socket.id) return;
        session.lastInputAt = Date.now();
        ptyProcess.write(data);
      });
    });

    // leave: room から退出（status/todos hook がタブ購読を解除する際に emit する）
    socket.on('leave', ({ room }: { room: string }) => {
      socket.leave(room);
    });

    // health-check: クライアントからの接続生死確認に即応答
    socket.on('health-check', () => {
      socket.emit('health-check-ack');
    });

    // disconnect → ハンドラ解除・アクティブソケットクリア・GCタイマーセット
    socket.on('disconnect', () => {
      dataHandlerDispose?.();
      exitHandlerDispose?.();
      if (boundSessionId) {
        // 所有者だった socket の切断時のみ GC をスケジュールする。
        // 再接続で新しい socket が既に所有者になっている場合や、ゾンビ/非所有 socket の
        // 遅延切断では GC を張らない（現役セッションが誤って GC 対象になるのを防ぐ）。
        const wasOwner = ptyManager.getActiveSocket(boundSessionId) === socket.id;
        ptyManager.clearActiveSocket(boundSessionId, socket.id);
        const next = ptyManager.removeTerminalSocket(boundSessionId, socket.id);
        if (wasOwner && next) {
          // 同じ PTY を表示している socket が残っている → 最後に使われた socket に所有権と
          // サイズを引き継ぐ（表示中なので GC は行わない）
          ptyManager.setActiveSocket(boundSessionId, next.socketId);
          const session = ptyManager.getSession(boundSessionId);
          if (session) ptyManager.resizePty(session, next.size);
        } else if (wasOwner) {
          // 表示中のクライアントがいなくなっても PTY のサイズはそのまま保つ。
          // 再表示時にサイズが同じなら replay だけで復元され、違えば resize で Claude が描き直す
          ptyManager.scheduleGc(boundSessionId);
        }
      }
    });
  });

  // GET /terminal/sessions - セッション一覧（デバッグ用）
  fastify.get('/terminal/sessions', async () => {
    return { sessions: ptyManager.listSessions() };
  });

  // POST /terminal/sessions - セッション作成（または既存セッション再利用）
  fastify.post<{ Body: CreateSessionBody }>('/terminal/sessions', async (request, reply) => {
    const { cwd, env, sessionId: requestedSessionId, agent, claude, command } = request.body ?? {};

    const sessionId = requestedSessionId ?? crypto.randomUUID();

    // 既存セッションが生きていれば再利用
    const existing = ptyManager.getSession(sessionId);
    if (existing && !(await isStaleOrgSession(existing))) {
      fastify.log.info({ sessionId }, 'Reusing existing PTY session');
      return reply.status(200).send({ sessionId, reused: true });
    }

    const orgName = orgOfSession(sessionId);

    // ログイン用 PTY は作り直さない（無ければ終わっている。ログインコマンドの無いシェルを出さない）
    if (sessionId.startsWith(LOGIN_SESSION_PREFIX)) {
      return reply.status(404).send({ error: 'Login session has ended. Close and try again.' });
    }

    const pending = pendingCreations.get(sessionId);
    const creation =
      pending ??
      (async () => {
        if (orgName !== null) {
          await startOrgSession(sessionId, orgName);
          return;
        }
        // タブの持ち主（Task / Space）の削除と直列化する。削除後はタブが無いので起動しない
        // （持ち主の無いシェルを作ると、削除した Space の PTY が残るのと同じことになる）
        const ownerRef = await getTabOwner(sessionId);
        if (!ownerRef) throw new PtyLaunchError('Tab not found', 404);
        await withOwnerLock(ownerRef, async () => {
          if (!(await getTabOwner(sessionId))) throw new PtyLaunchError('Tab not found', 404);
          const launchRequest = { cwd, env };
          const launch = await resolvePtyLaunch(sessionId, launchRequest);
          await startPtySession(sessionId, launch, {
            request: launchRequest,
            launchAgent: Boolean(agent ?? claude),
            command,
          });
        });
      })();
    if (!pending) {
      pendingCreations.set(sessionId, creation);
      void creation.catch(() => undefined).finally(() => pendingCreations.delete(sessionId));
    }

    try {
      await creation;
      if (pending) {
        fastify.log.info({ sessionId }, 'Reusing PTY session created by a concurrent request');
        return reply.status(200).send({ sessionId, reused: true });
      }
      return reply.status(201).send({ sessionId, reused: false });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof PtyLaunchError) {
        fastify.log.warn({ sessionId, err: message }, 'Failed to launch PTY');
        return reply.status(err.statusCode).send({ error: message });
      }
      return reply.status(500).send({ error: message });
    }
  });

  // POST /terminal/sessions/:sessionId/agent - 既存 PTY でエージェントを（再）起動する
  // コマンドはタブの mode に応じてサーバーで組み立てる。
  // /claude は旧パス（互換のため残す）
  for (const route of [
    '/terminal/sessions/:sessionId/agent',
    '/terminal/sessions/:sessionId/claude',
  ]) {
    fastify.post<{ Params: { sessionId: string } }>(route, async (request, reply) => {
      const { sessionId } = request.params;
      const session = ptyManager.getSession(sessionId);
      if (!session) {
        return reply.status(404).send({ error: 'Session not found' });
      }
      // エージェントなどが動いている間に書き込むと、そのコマンドの入力欄に入ってしまう
      if (!isShellForeground(session)) {
        return reply.status(409).send({
          error: 'ターミナルで実行中のコマンド（エージェント等）を終了してから実行してください',
        });
      }
      const tab = await prisma.tab.findUnique({ where: { tabId: sessionId } }).catch(() => null);
      const mode = (tab?.mode ?? 'claude') as TabMode;
      const agent = getAgentForMode(mode);
      let command: string;
      try {
        command = await agent.buildCommand(sessionId);
      } catch (err) {
        return reply.status(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
      // 環境変数の反映で PTY を作り直したときもエージェントを起動し直す
      session.options.launchAgent = true;
      await prepareAgentLaunchForSession(session, mode);
      session.pty.write(`${command}\n`);
      return reply.status(204).send();
    });
  }

  // POST /terminal/sessions/:sessionId/respawn - 環境変数の変更を今すぐ反映する（PTY を作り直す）
  fastify.post<{ Params: { sessionId: string } }>(
    '/terminal/sessions/:sessionId/respawn',
    async (request, reply) => {
      const ok = await respawnSessionNow(request.params.sessionId);
      if (!ok) return reply.status(404).send({ error: 'Session not found' });
      return reply.status(204).send();
    }
  );

  // DELETE /terminal/sessions/:sessionId - セッション明示削除（PTY kill）
  fastify.delete<{ Params: { sessionId: string } }>(
    '/terminal/sessions/:sessionId',
    async (request, reply) => {
      const { sessionId } = request.params;
      ptyManager.deleteSession(sessionId);
      return reply.status(204).send();
    }
  );

  // GET /terminal/sessions/:sessionId/snapshot - 再接続時に送る画面のスナップショットをdump（デバッグ用）
  fastify.get<{ Params: { sessionId: string } }>(
    '/terminal/sessions/:sessionId/snapshot',
    async (request, reply) => {
      const { sessionId } = request.params;
      const session = ptyManager.getSession(sessionId);
      if (!session) {
        return reply.status(404).send({ error: 'Session not found' });
      }
      const { cols, rows, data } = await session.mirror.snapshot();
      // 制御文字を可視化して返す
      const visible = data
        .replace(/\x1b/g, '<ESC>')
        .replace(/\r/g, '<CR>')
        .replace(/\n/g, '<LF>\n');
      return reply.send({
        sessionId,
        cols,
        rows,
        sizeBytes: data.length,
        raw: Buffer.from(data).toString('base64'),
        visible,
      });
    }
  );
}
