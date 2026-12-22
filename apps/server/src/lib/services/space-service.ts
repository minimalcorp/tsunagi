import * as fs from 'fs/promises';
import * as path from 'path';
import type {
  Space,
  SpaceDeleteCheck,
  SpacePathValidation,
  Tab,
} from '@minimalcorp/tsunagi-shared';
import * as spaceRepo from '../repositories/space.js';
import * as tabRepo from '../repositories/tab.js';
import { prisma } from '../db.js';
import {
  checkSpaceDirectory,
  isDirectoryRemovable,
  removeSpaceDirectory,
} from '../space-directory.js';
import { isInside, validateSpacePath } from '../space-path.js';
import { ptyManager } from '../../pty-manager.js';
import { findBusyTabs, type IOEmitter } from './tab-owner.js';
import { withOwnerLock } from '../owner-lock.js';

/**
 * Space（任意のディレクトリを起点にした作業単位）の操作。
 * Task と違い worktree を持たない。ディレクトリは、削除時に指定された時だけ消す。
 * Socket.IO の通知は space:* イベント（ボードの task:* と混ぜない）
 */

export interface SpaceServiceOptions {
  io?: IOEmitter;
}

export type SpaceIdentifier = { id?: string; session_id?: string; cwd?: string };

/** worktree の置き場所（worktree-manager.ts と同じ） */

const SPACE_STATUSES: Space['status'][] = ['backlog', 'planning', 'coding', 'reviewing', 'done'];

export class SpaceServiceError extends Error {
  constructor(
    message: string,
    public code:
      | 'SPACE_NOT_FOUND'
      | 'INVALID_PATH'
      | 'INVALID_STATUS'
      | 'INVALID_TITLE'
      | 'AGENT_RUNNING'
      | 'HAS_CHILD_SPACES'
      | 'DIRECTORY_NOT_REMOVABLE'
      | 'DIRECTORY_REMOVE_FAILED'
      | 'IDENTIFIER_REQUIRED'
      | 'TASK_SESSION',
    /** INVALID_PATH の時の判定結果 */
    public validation?: SpacePathValidation,
    /** AGENT_RUNNING の時の実行中タブ */
    public busyTabs?: { tabId: string; label: string }[]
  ) {
    super(message);
    this.name = 'SpaceServiceError';
  }
}

/** Task のセッションから space 系の操作が呼ばれた時のエラー */
function taskSessionError(): SpaceServiceError {
  return new SpaceServiceError(
    'This session belongs to a tsunagi Task, not a Space. ' +
      'Use tsunagi_get_task / tsunagi_update_task instead of the space tools.',
    'TASK_SESSION'
  );
}

/** id / session_id / cwd から未削除の Space を解決する */
export async function resolveSpace(identifier: SpaceIdentifier): Promise<Space | null> {
  if (!identifier.id && !identifier.session_id && !identifier.cwd) {
    throw new SpaceServiceError(
      'Identifier required: provide one of `id`, `session_id`, or `cwd`.',
      'IDENTIFIER_REQUIRED'
    );
  }
  const alive = (space: Space | null) => (space && !space.deletedAt ? space : null);

  if (identifier.id) return alive(await spaceRepo.getSpace(identifier.id));

  if (identifier.session_id) {
    const tab = await prisma.tab.findUnique({
      where: { tabId: identifier.session_id },
      select: { taskId: true, spaceId: true },
    });
    if (!tab) return null;
    if (!tab.spaceId) {
      if (tab.taskId) throw taskSessionError();
      return null;
    }
    return alive(await spaceRepo.getSpace(tab.spaceId));
  }

  if (identifier.cwd) {
    // cwd が Space のディレクトリそのものの時だけ。配下まで広げると、~ のような広い Space が
    // tsunagi の外で起動したセッションまで拾ってしまう（Space のタブは session_id で届く）
    const cwd = await fs.realpath(identifier.cwd).catch(() => path.resolve(identifier.cwd!));
    return (await spaceRepo.getSpaces()).find((space) => space.path === cwd) ?? null;
  }
  return null;
}

async function requireSpace(identifier: SpaceIdentifier): Promise<Space> {
  const space = await resolveSpace(identifier);
  if (!space) throw new SpaceServiceError('Space not found', 'SPACE_NOT_FOUND');
  return space;
}

function validateStatus(status: unknown): Space['status'] | undefined {
  if (status === undefined) return undefined;
  if (!SPACE_STATUSES.includes(status as Space['status'])) {
    throw new SpaceServiceError(
      `Invalid status. Must be one of: ${SPACE_STATUSES.join(', ')}`,
      'INVALID_STATUS'
    );
  }
  return status as Space['status'];
}

function validateTitle(title: unknown): string | undefined {
  if (title === undefined) return undefined;
  if (typeof title !== 'string' || !title.trim()) {
    throw new SpaceServiceError('Title must be a non-empty string', 'INVALID_TITLE');
  }
  return title.trim();
}

/**
 * パスを判定し、Space に使えるか確かめる。存在しなければ作る（create の確認は UI で済ませる前提）。
 * 使えないパスは INVALID_PATH（validation 付き）
 */
interface PreparedPath {
  path: string;
  /** このリクエストで作ったディレクトリの最上位（既にあれば undefined） */
  createdRoot?: string;
}

/** 作ったディレクトリを、空のものだけ下から消す（中身があれば残す） */
async function removeCreatedDirs(prepared: PreparedPath): Promise<void> {
  if (!prepared.createdRoot) return;
  let dir = prepared.path;
  while (isInside(dir, prepared.createdRoot) || dir === prepared.createdRoot) {
    try {
      await fs.rmdir(dir);
    } catch {
      return;
    }
    if (dir === prepared.createdRoot) return;
    dir = path.dirname(dir);
  }
}

async function preparePath(
  rawPath: unknown,
  options: { excludeSpaceId?: string } = {}
): Promise<PreparedPath> {
  const validation = await validateSpacePath(rawPath, options);
  if (validation.status !== 'ok' && validation.status !== 'create') {
    throw new SpaceServiceError(
      validation.message ?? 'This path cannot be used for a Space',
      'INVALID_PATH',
      validation
    );
  }
  if (validation.status === 'create') {
    const createdRoot = await fs.mkdir(validation.path, { recursive: true });
    return { path: validation.path, createdRoot };
  }
  return { path: validation.path };
}

/** 同じパスの未削除 Space がある（DB の一意制約）。判定と保存の間に別のリクエストが作った場合 */
function isDuplicatePath(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * 保存して、パスの重複で弾かれたら判定し直して space-exists（既存 Space への導線付き）にする
 */
async function savePath<T>(
  prepared: PreparedPath,
  options: { excludeSpaceId?: string },
  save: () => Promise<T>
): Promise<T> {
  const realPath = prepared.path;
  try {
    return await save();
  } catch (error) {
    // 重複は同じパスの Space を別のリクエストが作った場合。そのディレクトリは相手のものなので残す
    if (!isDuplicatePath(error)) {
      await removeCreatedDirs(prepared);
      throw error;
    }
    const validation = await validateSpacePath(realPath, options);
    throw new SpaceServiceError(
      validation.message ?? 'A Space already uses this directory',
      'INVALID_PATH',
      validation
    );
  }
}

export async function listSpaces(): Promise<Space[]> {
  return spaceRepo.getSpaces();
}

export async function getSpace(identifier: SpaceIdentifier): Promise<Space> {
  return requireSpace(identifier);
}

/** Space のディレクトリが今も存在するか（ディレクトリとして） */
export async function directoryExists(space: Space): Promise<boolean> {
  const stat = await fs.stat(space.path).catch(() => null);
  return Boolean(stat?.isDirectory());
}

export async function createSpace(
  params: { path?: unknown; title?: unknown; description?: unknown; status?: unknown },
  options?: SpaceServiceOptions
): Promise<Space> {
  const status = validateStatus(params.status) ?? 'backlog';
  const title =
    params.title === undefined || params.title === '' ? undefined : validateTitle(params.title);
  const prepared = await preparePath(params.path);
  const realPath = prepared.path;
  const space = await savePath(prepared, {}, () =>
    spaceRepo.createSpace({
      path: realPath,
      title: title ?? path.basename(realPath),
      description: typeof params.description === 'string' ? params.description : '',
      status,
    })
  );
  options?.io?.emit('space:created', { space });
  return space;
}

export async function updateSpace(
  identifier: SpaceIdentifier,
  updates: { title?: unknown; description?: unknown; status?: unknown },
  options?: SpaceServiceOptions
): Promise<Space> {
  const space = await requireSpace(identifier);
  const updated = await spaceRepo.updateSpace(space.id, {
    title: validateTitle(updates.title),
    description: typeof updates.description === 'string' ? updates.description : undefined,
    status: validateStatus(updates.status),
  });
  if (!updated) throw new SpaceServiceError('Space not found', 'SPACE_NOT_FOUND');
  options?.io?.emit('space:updated', { space: updated });
  return updated;
}

/** ディレクトリが見つからない Space のパスを付け替える（作成時と同じ判定を通す） */
export async function changeSpacePath(
  id: string,
  rawPath: unknown,
  options?: SpaceServiceOptions
): Promise<Space> {
  const updated = await withOwnerLock({ kind: 'space', id }, async () => {
    const space = await requireSpace({ id });
    await assertNotBusy(space, 'change-path');
    const prepared = await preparePath(rawPath, { excludeSpaceId: space.id });
    const saved = await savePath(prepared, { excludeSpaceId: space.id }, () =>
      spaceRepo.updateSpace(space.id, { path: prepared.path })
    );
    // 旧ディレクトリで動いている PTY を止める（タブを開き直すと新しいディレクトリで起動する）
    for (const tab of space.tabs) ptyManager.deleteSession(tab.tab_id);
    return saved;
  });
  if (!updated) throw new SpaceServiceError('Space not found', 'SPACE_NOT_FOUND');
  options?.io?.emit('space:updated', { space: updated });
  return updated;
}

/** ディレクトリが見つからない Space のディレクトリを同じパスで作り直す（空のディレクトリ） */
export async function recreateSpaceDirectory(
  id: string,
  options?: SpaceServiceOptions
): Promise<Space> {
  const space = await requireSpace({ id });
  // 作り直す場所が tsunagi の管理領域等に変わっていないか、作成時と同じ判定を通す
  await preparePath(space.path, { excludeSpaceId: space.id });
  options?.io?.emit('space:updated', { space });
  return space;
}

/** 実行中（running / waiting で PTY が生きている）のタブ。表示用のラベル付き */
type BusyTab = {
  tabId: string;
  mode: Tab['mode'];
  name: string | null;
  autoName: string | null;
  label: string;
};

async function busyTabLabels(space: Space): Promise<BusyTab[]> {
  const busy = await findBusyTabs({ kind: 'space', id: space.id });
  return busy.map((tab) => ({
    tabId: tab.tabId,
    mode: tab.mode as Tab['mode'],
    name: tab.name ?? null,
    autoName: tab.autoName ?? null,
    label: tab.name ?? tab.autoName ?? tab.mode,
  }));
}

/** このディレクトリの中にある他の Space（孫以下も含む。パス順） */
async function findChildSpaces(space: Space): Promise<Space[]> {
  return (await spaceRepo.getSpaces())
    .filter((other) => other.id !== space.id && isInside(other.path, space.path))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** 削除の確認前に使う: 削除できない理由（実行中のタブ・中の Space）とディレクトリの状態 */
export async function checkSpaceDeletion(id: string): Promise<SpaceDeleteCheck> {
  const space = await requireSpace({ id });
  const [busyTabs, children, directory] = await Promise.all([
    busyTabLabels(space),
    findChildSpaces(space),
    checkSpaceDirectory(space.path),
  ]);
  return {
    busyTabs: busyTabs.map(({ tabId, mode, name, autoName }) => ({ tabId, mode, name, autoName })),
    childSpaces: children.map(({ id, title, path }) => ({ id, title, path })),
    directory,
  };
}

/** 実行中の agent がいれば AGENT_RUNNING（action: 拒否した操作。メッセージに使う） */
async function assertNotBusy(space: Space, action: 'delete' | 'change-path'): Promise<void> {
  const busyTabs = await busyTabLabels(space);
  if (busyTabs.length === 0) return;
  const what = action === 'delete' ? 'deleting the Space' : 'changing its path';
  throw new SpaceServiceError(
    `"${space.title}" has a running agent. Stop it before ${what}.`,
    'AGENT_RUNNING',
    undefined,
    busyTabs
  );
}

/**
 * Space を削除する（論理削除）。タブ・編集履歴を消して PTY を止める。
 * deleteDirectory の時だけディレクトリも中身ごと消す（元に戻せない）。
 * 実行中の agent がいる・中に別の Space があれば拒否する
 */
export async function deleteSpace(
  identifier: SpaceIdentifier,
  { deleteDirectory }: { deleteDirectory: boolean },
  options?: SpaceServiceOptions
): Promise<void> {
  const target = await requireSpace(identifier);
  // タブ作成・PTY 起動と直列化する。ロック中に作られるタブ・PTY は無いので、
  // ここで集めたタブの PTY をすべて止めれば残らない
  await withOwnerLock({ kind: 'space', id: target.id }, async () => {
    const space = await requireSpace({ id: target.id });
    await assertNotBusy(space, 'delete');
    const children = await findChildSpaces(space);
    if (children.length > 0) {
      throw new SpaceServiceError(
        `"${space.title}" contains other Spaces (${children.map((c) => c.title).join(', ')}). Delete them first.`,
        'HAS_CHILD_SPACES'
      );
    }
    if (deleteDirectory) {
      if (!(await isDirectoryRemovable(space.path))) {
        throw new SpaceServiceError(
          `The directory cannot be deleted: ${space.path}`,
          'DIRECTORY_NOT_REMOVABLE'
        );
      }
      // 先にディレクトリを消す。失敗したら Space を残し、やり直せるようにする
      for (const tab of space.tabs) ptyManager.deleteSession(tab.tab_id);
      try {
        await removeSpaceDirectory(space.path);
      } catch (error) {
        throw new SpaceServiceError(
          `Failed to delete the directory (some files may already be gone): ${
            error instanceof Error ? error.message : String(error)
          }`,
          'DIRECTORY_REMOVE_FAILED'
        );
      }
    }
    const tabIds = await spaceRepo.deleteSpace(space.id);
    if (!tabIds) throw new SpaceServiceError('Space not found', 'SPACE_NOT_FOUND');
    for (const tabId of tabIds) ptyManager.deleteSession(tabId);
  });
  options?.io?.emit('space:deleted', { spaceId: target.id });
}

/** Space の全タブを既読にする（詳細を開いた = 確認した） */
export async function markSpaceRead(id: string, options?: SpaceServiceOptions): Promise<Space> {
  const space = await requireSpace({ id });
  const count = await tabRepo.markTabsRead({ kind: 'space', id: space.id });
  if (count === 0) return space;
  const updated = (await spaceRepo.getSpace(space.id)) ?? space;
  options?.io?.emit('space:updated', { space: updated });
  return updated;
}
