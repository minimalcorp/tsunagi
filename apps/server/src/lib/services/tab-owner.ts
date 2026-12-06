import type { Space, Task } from '@minimalcorp/tsunagi-shared';
import * as taskRepo from '../repositories/task.js';
import * as spaceRepo from '../repositories/space.js';
import { getTabOwner, ownerWhere, type TabOwnerRef } from '../repositories/tab.js';
import { getWorktreePath } from '../worktree-manager.js';
import { prisma } from '../db.js';
import { ptyManager } from '../../pty-manager.js';

/**
 * タブの持ち主（Task / Space）の実体。Task と Space で振る舞いが違う処理（cwd・環境変数・通知・
 * 編集ファイルの記録先など）は、ここで解決した kind で分岐する
 */
export type ResolvedTabOwner =
  | { kind: 'task'; task: Task; cwd: string }
  | { kind: 'space'; space: Space; cwd: string };

export interface IOEmitter {
  emit: (event: string, data: unknown) => void;
}

/** 持ち主の参照から実体を引く（存在しなければ null。論理削除済みも返す） */
export async function resolveOwner(ref: TabOwnerRef): Promise<ResolvedTabOwner | null> {
  if (ref.kind === 'task') {
    const task = await taskRepo.getTask(ref.id);
    return task
      ? { kind: 'task', task, cwd: getWorktreePath(task.owner, task.repo, task.branch) }
      : null;
  }
  const space = await spaceRepo.getSpace(ref.id);
  return space ? { kind: 'space', space, cwd: space.path } : null;
}

/** タブ ID から持ち主の実体を引く（Tab が無い PTY・不正な行は null） */
export async function resolveTabOwner(tabId: string): Promise<ResolvedTabOwner | null> {
  const ref = await getTabOwner(tabId);
  return ref ? resolveOwner(ref) : null;
}

/** 持ち主の表示名（restart blocker 等） */
export function ownerTitle(owner: ResolvedTabOwner): string {
  return owner.kind === 'task' ? owner.task.title : owner.space.title;
}

/**
 * タブの増減・名前の変化を他の画面に通知する。
 * Task はボード・タスク詳細が購読する task:tabs-changed、Space は space:tabs-changed。
 * イベントを分けて、ボード（useLiveTasks）に Space が混ざらないようにする
 */
export async function emitTabsChanged(ref: TabOwnerRef, io: IOEmitter | undefined): Promise<void> {
  if (!io) return;
  if (ref.kind === 'task') {
    const task = await taskRepo.getTask(ref.id);
    if (task) io.emit('task:tabs-changed', { task });
    return;
  }
  const space = await spaceRepo.getSpace(ref.id);
  if (space) io.emit('space:tabs-changed', { space });
}

/**
 * 持ち主のタブのうち、エージェントが実行中（running / waiting）で PTY が生きているもの。
 * PTY が無いタブは前回終了時の status が残っているだけなので除く
 */
export async function findBusyTabs(
  ref: TabOwnerRef
): Promise<{ tabId: string; name: string | null; autoName: string | null; mode: string }[]> {
  const tabs = await prisma.tab.findMany({
    where: { ...ownerWhere(ref), status: { in: ['running', 'waiting'] } },
    select: { tabId: true, name: true, autoName: true, mode: true },
  });
  return tabs.filter((tab) => ptyManager.getSession(tab.tabId));
}
