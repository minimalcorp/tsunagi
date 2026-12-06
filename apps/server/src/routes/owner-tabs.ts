import type { FastifyInstance } from 'fastify';
import type { Tab, TabOwnerKind } from '@minimalcorp/tsunagi-shared';
import { LocalFileError, resolveViewableFile } from '../lib/local-file.js';
import { openFileTab } from '../lib/services/file-tab.js';
import { getAgent } from '../lib/agents/index.js';
import * as tabRepo from '../lib/repositories/tab.js';
import type { TabOwnerRef } from '../lib/repositories/tab.js';
import { ptyManager } from '../pty-manager.js';
import { renameTab, TaskServiceError } from '../lib/services/task-service.js';
import { emitTabsChanged, resolveOwner, type IOEmitter } from '../lib/services/tab-owner.js';
import { withOwnerLock } from '../lib/owner-lock.js';

interface TabUpdateBody {
  [key: string]: unknown;
}

/**
 * タブの CRUD を `/<collection>/:id/tabs` に登録する（Task: tasks、Space: spaces）。
 * タブ自体の操作は持ち主によらず同じ。持ち主の存在確認と通知先（task:* / space:*）だけが分かれる
 */
export function registerOwnerTabRoutes(
  fastify: FastifyInstance,
  options: { kind: TabOwnerKind; collection: 'tasks' | 'spaces'; io: IOEmitter }
): void {
  const { kind, collection, io } = options;
  const label = kind === 'task' ? 'Task' : 'Space';
  const ownerOf = (id: string): TabOwnerRef => ({ kind, id });

  /** 未削除の持ち主か（論理削除済みの持ち主にはタブを作らせない） */
  const ownerExists = async (ref: TabOwnerRef): Promise<boolean> => {
    const owner = await resolveOwner(ref);
    if (!owner) return false;
    return owner.kind === 'task' ? !owner.task.deletedAt : !owner.space.deletedAt;
  };

  // GET /<collection>/:id/tabs
  fastify.get<{ Params: { id: string } }>(`/${collection}/:id/tabs`, async (request, reply) => {
    try {
      const owner = ownerOf(request.params.id);
      if (!(await ownerExists(owner))) {
        return reply.status(404).send({ error: `${label} not found` });
      }
      return reply.status(200).send({ data: { tabs: await tabRepo.listTabs(owner) } });
    } catch (error) {
      fastify.log.error(error, `GET /${collection}/:id/tabs error`);
      return reply.status(500).send({ error: 'Failed to fetch tabs' });
    }
  });

  // POST /<collection>/:id/tabs
  fastify.post<{ Params: { id: string }; Body: { mode?: Tab['mode']; filePath?: string } }>(
    `/${collection}/:id/tabs`,
    async (request, reply) => {
      try {
        const owner = ownerOf(request.params.id);
        const requested = request.body?.mode;
        if (!(await ownerExists(owner))) {
          return reply.status(404).send({ error: `${label} not found` });
        }

        // File Viewer タブ: PTY を持たない。同じファイルのタブがあれば再利用する（旧 'markdown' も受け付ける）
        if (requested === 'file' || (requested as string) === 'markdown') {
          const result = await openFileTab(owner, request.body?.filePath, { io });
          if (!result) {
            return reply.status(404).send({ error: `${label} not found` });
          }
          return reply
            .status(result.reused ? 200 : 201)
            .send({ data: { tab: result.tab, reused: result.reused } });
        }

        const mode: Tab['mode'] =
          requested === 'terminal' || (requested && getAgent(requested)) ? requested : 'claude';
        // 削除と同時に作られないよう、存在確認と作成をまとめて排他する
        const newTab = await withOwnerLock(owner, async () =>
          (await ownerExists(owner)) ? tabRepo.createTab(owner, mode) : null
        );
        if (!newTab) {
          return reply.status(404).send({ error: `${label} not found` });
        }
        await emitTabsChanged(owner, io);
        return reply.status(201).send({ data: { tab: newTab } });
      } catch (error) {
        if (error instanceof LocalFileError) {
          return reply.status(error.statusCode).send({ error: error.message });
        }
        fastify.log.error(error, `POST /${collection}/:id/tabs error`);
        return reply.status(500).send({ error: 'Failed to create tab' });
      }
    }
  );

  // PUT /<collection>/:id/tabs/:tab_id
  fastify.put<{ Params: { id: string; tab_id: string }; Body: TabUpdateBody }>(
    `/${collection}/:id/tabs/:tab_id`,
    async (request, reply) => {
      try {
        const owner = ownerOf(request.params.id);
        const { tab_id } = request.params;
        const { name, ...rest } = request.body ?? {};
        const hasName = 'name' in (request.body ?? {});
        // file タブの表示ファイル差し替え（相対リンク遷移）。タブ作成と同じ検証を通す
        if (rest.filePath !== undefined) {
          rest.filePath = (await resolveViewableFile(rest.filePath)).realPath;
        }
        let updatedTab: Tab | null = null;
        if (Object.keys(rest).length > 0 || !hasName) {
          updatedTab = await tabRepo.updateTab(owner, tab_id, rest);
          if (!updatedTab) {
            return reply.status(404).send({ error: 'Tab not found' });
          }
        }
        // name は検証して他の画面にも通知する（空文字・null で名前を外す）。他の項目の更新後に行い、
        // 失敗した更新の途中で通知しない
        if (hasName) {
          updatedTab = await renameTab(tab_id, name, { io, owner });
        }
        if (!updatedTab) {
          return reply.status(404).send({ error: 'Tab not found' });
        }
        if (rest.filePath !== undefined) await emitTabsChanged(owner, io);
        return reply.status(200).send({ data: { tab: updatedTab } });
      } catch (error) {
        if (error instanceof TaskServiceError) {
          const status = error.code === 'INVALID_TAB_NAME' ? 400 : 404;
          return reply.status(status).send({ error: error.message });
        }
        if (error instanceof LocalFileError) {
          return reply.status(error.statusCode).send({ error: error.message });
        }
        fastify.log.error(error, `PUT /${collection}/:id/tabs/:tab_id error`);
        return reply.status(500).send({ error: 'Failed to update tab' });
      }
    }
  );

  // DELETE /<collection>/:id/tabs/:tab_id
  fastify.delete<{ Params: { id: string; tab_id: string } }>(
    `/${collection}/:id/tabs/:tab_id`,
    async (request, reply) => {
      try {
        const owner = ownerOf(request.params.id);
        const { tab_id } = request.params;
        const success = await tabRepo.deleteTab(owner, tab_id);
        if (!success) {
          return reply.status(404).send({ error: 'Tab not found' });
        }
        // タブの PTY(=エージェントのプロセス) も止める。残すと GC(30分) まで動き続けるため
        ptyManager.deleteSession(tab_id);
        await emitTabsChanged(owner, io);
        return reply.status(200).send({ data: { success: true } });
      } catch (error) {
        fastify.log.error(error, `DELETE /${collection}/:id/tabs/:tab_id error`);
        return reply.status(500).send({ error: 'Failed to delete tab' });
      }
    }
  );
}
