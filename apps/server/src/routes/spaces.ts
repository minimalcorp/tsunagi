import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Server as SocketIOServer } from 'socket.io';
import {
  SpaceServiceError,
  changeSpacePath,
  checkSpaceDeletion,
  createSpace,
  deleteSpace,
  directoryExists,
  getSpace,
  listSpaces,
  markSpaceRead,
  recreateSpaceDirectory,
  updateSpace,
} from '../lib/services/space-service.js';
import {
  detectGit,
  listDirectorySuggestions,
  suggestTemporaryPath,
  validateSpacePath,
} from '../lib/space-path.js';
import { registerOwnerTabRoutes } from './owner-tabs.js';

interface FastifyWithIO extends FastifyInstance {
  io: SocketIOServer;
}

const ERROR_STATUS: Record<SpaceServiceError['code'], number> = {
  SPACE_NOT_FOUND: 404,
  INVALID_PATH: 400,
  INVALID_STATUS: 400,
  INVALID_TITLE: 400,
  AGENT_RUNNING: 409,
  HAS_CHILD_SPACES: 409,
  DIRECTORY_NOT_REMOVABLE: 409,
  DIRECTORY_REMOVE_FAILED: 500,
  IDENTIFIER_REQUIRED: 400,
  TASK_SESSION: 400,
};

export async function spacesRoutes(fastify: FastifyInstance) {
  const io = (fastify as FastifyWithIO).io;

  /** SpaceServiceError を HTTP に変換する（それ以外は 500） */
  const handleError = (reply: FastifyReply, error: unknown, label: string) => {
    if (error instanceof SpaceServiceError) {
      return reply.status(ERROR_STATUS[error.code]).send({
        error: error.message,
        code: error.code,
        ...(error.validation && { validation: error.validation }),
        ...(error.busyTabs && { busyTabs: error.busyTabs }),
      });
    }
    fastify.log.error(error, label);
    return reply.status(500).send({ error: 'Internal error' });
  };

  // GET /spaces
  fastify.get('/spaces', async (_request, reply) => {
    try {
      return reply.status(200).send({ data: { spaces: await listSpaces() } });
    } catch (error) {
      return handleError(reply, error, 'GET /spaces error');
    }
  });

  // POST /spaces/validate - パスの判定（作成前・パス変更前）
  fastify.post<{ Body: { path?: unknown; excludeSpaceId?: string } }>(
    '/spaces/validate',
    async (request, reply) => {
      try {
        const validation = await validateSpacePath(request.body?.path, {
          excludeSpaceId: request.body?.excludeSpaceId,
        });
        return reply.status(200).send({ data: validation });
      } catch (error) {
        return handleError(reply, error, 'POST /spaces/validate error');
      }
    }
  );

  // GET /spaces/temporary-path - 一時ディレクトリのパスを提案する（まだ作らない）
  fastify.get('/spaces/temporary-path', async (_request, reply) => {
    try {
      return reply.status(200).send({ data: { path: await suggestTemporaryPath() } });
    } catch (error) {
      return handleError(reply, error, 'GET /spaces/temporary-path error');
    }
  });

  // GET /fs/dirs?prefix= - 入力途中のパスに続くディレクトリの候補
  fastify.get<{ Querystring: { prefix?: string } }>('/fs/dirs', async (request, reply) => {
    try {
      const dirs = await listDirectorySuggestions(request.query.prefix);
      return reply.status(200).send({ data: { dirs } });
    } catch (error) {
      return handleError(reply, error, 'GET /fs/dirs error');
    }
  });

  // POST /spaces - 作成（存在しないディレクトリは作る。確認は UI で行う）
  fastify.post<{
    Body: { path?: unknown; title?: unknown; description?: unknown; status?: unknown };
  }>('/spaces', async (request, reply) => {
    try {
      const space = await createSpace(request.body ?? {}, { io });
      return reply.status(201).send({ data: { space } });
    } catch (error) {
      return handleError(reply, error, 'POST /spaces error');
    }
  });

  // GET /spaces/:id
  fastify.get<{ Params: { id: string } }>('/spaces/:id', async (request, reply) => {
    try {
      const space = await getSpace({ id: request.params.id });
      const exists = await directoryExists(space);
      // git 管理下ならヘッダーにブランチを出す（git 管理外・ディレクトリが無い場合は null）
      const git = exists ? ((await detectGit(space.path)) ?? null) : null;
      return reply.status(200).send({ data: { space, directoryExists: exists, git } });
    } catch (error) {
      return handleError(reply, error, 'GET /spaces/:id error');
    }
  });

  // PUT /spaces/:id - title / description / status
  fastify.put<{
    Params: { id: string };
    Body: { title?: unknown; description?: unknown; status?: unknown };
  }>('/spaces/:id', async (request, reply) => {
    try {
      const space = await updateSpace({ id: request.params.id }, request.body ?? {}, { io });
      return reply.status(200).send({ data: { space } });
    } catch (error) {
      return handleError(reply, error, 'PUT /spaces/:id error');
    }
  });

  // GET /spaces/:id/delete-check - 削除の確認前に、削除できない理由とディレクトリの状態を返す
  fastify.get<{ Params: { id: string } }>('/spaces/:id/delete-check', async (request, reply) => {
    try {
      return reply.status(200).send({ data: await checkSpaceDeletion(request.params.id) });
    } catch (error) {
      return handleError(reply, error, 'GET /spaces/:id/delete-check error');
    }
  });

  // DELETE /spaces/:id?directory=true - 論理削除。directory=true の時だけディレクトリも中身ごと消す。
  // 実行中の agent がいる・中に別の Space があれば 409
  fastify.delete<{ Params: { id: string }; Querystring: { directory?: string } }>(
    '/spaces/:id',
    async (request, reply) => {
      try {
        const deleteDirectory = request.query.directory === 'true';
        await deleteSpace({ id: request.params.id }, { deleteDirectory }, { io });
        return reply.status(200).send({ data: { success: true } });
      } catch (error) {
        return handleError(reply, error, 'DELETE /spaces/:id error');
      }
    }
  );

  // PUT /spaces/:id/path - ディレクトリが見つからない時のパス変更
  fastify.put<{ Params: { id: string }; Body: { path?: unknown } }>(
    '/spaces/:id/path',
    async (request, reply) => {
      try {
        const space = await changeSpacePath(request.params.id, request.body?.path, { io });
        return reply.status(200).send({ data: { space } });
      } catch (error) {
        return handleError(reply, error, 'PUT /spaces/:id/path error');
      }
    }
  );

  // POST /spaces/:id/recreate-directory - 同じパスに空のディレクトリを作り直す
  fastify.post<{ Params: { id: string } }>(
    '/spaces/:id/recreate-directory',
    async (request, reply) => {
      try {
        const space = await recreateSpaceDirectory(request.params.id, { io });
        return reply.status(200).send({ data: { space } });
      } catch (error) {
        return handleError(reply, error, 'POST /spaces/:id/recreate-directory error');
      }
    }
  );

  // POST /spaces/:id/read - 全タブを既読にする（詳細を開いた = 確認した）
  fastify.post<{ Params: { id: string } }>('/spaces/:id/read', async (request, reply) => {
    try {
      const space = await markSpaceRead(request.params.id, { io });
      return reply.status(200).send({ data: { space } });
    } catch (error) {
      return handleError(reply, error, 'POST /spaces/:id/read error');
    }
  });

  // タブの CRUD（Task と共通の実装）
  registerOwnerTabRoutes(fastify, { kind: 'space', collection: 'spaces', io });
}
