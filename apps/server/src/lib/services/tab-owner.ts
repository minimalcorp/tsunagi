import type { Space, Tab } from '@minimalcorp/tsunagi-shared';
import * as spaceRepo from '../repositories/space.js';
import * as tabRepo from '../repositories/tab.js';
import { getTabOwner, ownerWhere, type TabOwnerRef } from '../repositories/tab.js';
import { prisma } from '../db.js';
import { ptyManager } from '../../pty-manager.js';

/** タブの持ち主（Space）の実体 */
export interface ResolvedTabOwner {
  kind: 'space';
  space: Space;
  cwd: string;
}

export interface IOEmitter {
  emit: (event: string, data: unknown) => void;
}

/** 持ち主の参照から実体を引く（存在しなければ null。論理削除済みも返す） */
export async function resolveOwner(ref: TabOwnerRef): Promise<ResolvedTabOwner | null> {
  const space = await spaceRepo.getSpace(ref.id);
  return space ? { kind: 'space', space, cwd: space.path } : null;
}

/** タブ ID から持ち主の実体を引く（Tab が無い PTY・Space に紐づかない行は null） */
export async function resolveTabOwner(tabId: string): Promise<ResolvedTabOwner | null> {
  const ref = await getTabOwner(tabId);
  return ref ? resolveOwner(ref) : null;
}

/** タブの増減・名前の変化を他の画面に通知する */
export async function emitTabsChanged(ref: TabOwnerRef, io: IOEmitter | undefined): Promise<void> {
  if (!io) return;
  const space = await spaceRepo.getSpace(ref.id);
  if (space) io.emit('space:tabs-changed', { space });
}

export class TabServiceError extends Error {
  constructor(
    message: string,
    public code: 'TAB_NOT_FOUND' | 'INVALID_TAB_NAME'
  ) {
    super(message);
    this.name = 'TabServiceError';
  }
}

/**
 * タブ名を変更する（空文字・null で名前を外し、自動の名前 → 既定表示に戻す）。
 * owner を渡すとその持ち主のタブに限る。タブの持ち主へ変更を通知する
 */
export async function renameTab(
  tabId: string,
  rawName: unknown,
  options?: { io?: IOEmitter; owner?: TabOwnerRef }
): Promise<Tab> {
  const name = tabRepo.normalizeTabName(rawName);
  if (name === undefined) {
    throw new TabServiceError(
      `Tab name must be a string of at most ${tabRepo.TAB_NAME_MAX_LENGTH} characters`,
      'INVALID_TAB_NAME'
    );
  }
  const result = await tabRepo.renameTab(tabId, name, options?.owner);
  if (!result) {
    throw new TabServiceError('Tab not found', 'TAB_NOT_FOUND');
  }
  await emitTabsChanged(result.owner, options?.io);
  return result.tab;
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
