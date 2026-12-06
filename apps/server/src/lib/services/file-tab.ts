import type { Tab } from '@minimalcorp/tsunagi-shared';
import * as tabRepo from '../repositories/tab.js';
import type { TabOwnerRef } from '../repositories/tab.js';
import { resolveViewableFile } from '../local-file.js';
import { emitTabsChanged, resolveOwner, type IOEmitter } from './tab-owner.js';
import { withOwnerLock } from '../owner-lock.js';

export interface OpenFileTabResult {
  tab: Tab;
  /** 既存タブを再利用した場合 true */
  reused: boolean;
}

/**
 * 持ち主（Task / Space）に File Viewer タブを開く。同じファイル（realpath）のタブがあれば再利用する。
 * パスが不正・対応外の場合は LocalFileError を投げる。持ち主が無ければ null
 */
export async function openFileTab(
  ownerRef: TabOwnerRef,
  rawPath: unknown,
  options: { unread?: boolean; io?: IOEmitter } = {}
): Promise<OpenFileTabResult | null> {
  const { realPath } = await resolveViewableFile(rawPath);
  const result = await withOwnerLock(ownerRef, async () => {
    const owner = await resolveOwner(ownerRef);
    // 削除済みの持ち主にはタブを作らない（HTTP のタブ作成と同じ規則）
    if (!owner || (owner.kind === 'task' ? owner.task.deletedAt : owner.space.deletedAt)) {
      return null;
    }
    return openOrReuse(ownerRef, owner.kind === 'task' ? owner.task.tabs : owner.space.tabs);
  });
  if (!result) return null;
  await emitTabsChanged(ownerRef, options.io);
  return result;

  async function openOrReuse(ref: TabOwnerRef, tabs: Tab[]): Promise<OpenFileTabResult | null> {
    const existing = tabs.find((tab) => tab.mode === 'file' && tab.filePath === realPath);
    let tab: Tab | null;
    let reused = false;
    if (existing) {
      reused = true;
      tab = options.unread
        ? await tabRepo.updateTab(ref, existing.tab_id, { unread: true })
        : existing;
    } else {
      tab = await tabRepo.createTab(ref, 'file', {
        filePath: realPath,
        unread: options.unread ?? false,
      });
    }
    return tab ? { tab, reused } : null;
  }
}
