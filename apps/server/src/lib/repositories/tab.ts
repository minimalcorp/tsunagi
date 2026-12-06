import type { Tab, TabOwnerKind } from '@minimalcorp/tsunagi-shared';
import { prisma } from '../db.js';

/**
 * タブの持ち主（Task か Space）。
 * Tab は taskId / spaceId のどちらか一方だけを持つ。Task / Space で振る舞いが違う処理は、
 * この参照の kind で分岐する
 */
export interface TabOwnerRef {
  kind: TabOwnerKind;
  id: string;
}

/** Prisma の where 句（持ち主で絞り込む） */
export function ownerWhere(owner: TabOwnerRef): { taskId: string } | { spaceId: string } {
  return owner.kind === 'task' ? { taskId: owner.id } : { spaceId: owner.id };
}

/** DB の Tab 行から持ち主を取り出す（どちらも無い不正な行は null） */
export function ownerOfTabRow(row: {
  taskId: string | null;
  spaceId: string | null;
}): TabOwnerRef | null {
  if (row.taskId) return { kind: 'task', id: row.taskId };
  if (row.spaceId) return { kind: 'space', id: row.spaceId };
  return null;
}

/** タブ ID から持ち主を引く（タブが無ければ null） */
export async function getTabOwner(tabId: string): Promise<TabOwnerRef | null> {
  const row = await prisma.tab.findUnique({
    where: { tabId },
    select: { taskId: true, spaceId: true },
  });
  return row ? ownerOfTabRow(row) : null;
}

/** File Viewer タブの DB 上の mode（旧 'markdown' を含む。読み出し時は 'file' に正規化する） */
export const FILE_TAB_DB_MODES = ['file', 'markdown'];

/** 廃止したローカルLLM（Claude Code）タブの DB 上の mode。読み出し時は 'claude' に正規化する */
const LEGACY_LOCAL_LLM_DB_MODES = ['local', 'ollama', 'lmstudio'];

function normalizeTabMode(mode: string): Tab['mode'] {
  if (FILE_TAB_DB_MODES.includes(mode)) return 'file';
  if (LEGACY_LOCAL_LLM_DB_MODES.includes(mode)) return 'claude';
  return mode as Tab['mode'];
}

/** 持ち主にタブを作る（持ち主の存在確認は呼び出し側で行う） */
export async function createTab(
  owner: TabOwnerRef,
  mode: Tab['mode'] = 'claude',
  options: { filePath?: string; unread?: boolean } = {}
): Promise<Tab> {
  // order は既存タブの最大値+1
  const last = await prisma.tab.findFirst({
    where: ownerWhere(owner),
    orderBy: { order: 'desc' },
    select: { order: true },
  });
  const newTab = await prisma.tab.create({
    data: {
      tabId: crypto.randomUUID(),
      ...ownerWhere(owner),
      order: (last?.order ?? 0) + 1,
      status: 'idle',
      mode,
      filePath: options.filePath ?? null,
      unread: options.unread ?? false,
      startedAt: new Date(),
    },
  });
  return mapTab(newTab);
}

/** 持ち主のタブ一覧（表示順） */
export async function listTabs(owner: TabOwnerRef): Promise<Tab[]> {
  const rows = await prisma.tab.findMany({ where: ownerWhere(owner), orderBy: { order: 'asc' } });
  return rows.map(mapTab);
}

// タブ取得（持ち主のタブに限る）
export async function getTab(owner: TabOwnerRef, tab_id: string): Promise<Tab | null> {
  const tab = await prisma.tab.findFirst({ where: { ...ownerWhere(owner), tabId: tab_id } });
  return tab ? mapTab(tab) : null;
}

// タブ更新（持ち主のタブに限る）
export async function updateTab(
  owner: TabOwnerRef,
  tab_id: string,
  updates: Partial<Omit<Tab, 'tab_id' | 'order' | 'startedAt'>>
): Promise<Tab | null> {
  const tab = await prisma.tab.findFirst({ where: { ...ownerWhere(owner), tabId: tab_id } });
  if (!tab) return null;

  const updatedTab = await prisma.tab.update({
    where: { tabId: tab_id },
    data: {
      ...(updates.status && { status: updates.status }),
      ...(updates.unread !== undefined && { unread: updates.unread }),
      // file タブのみ表示ファイルを差し替え可能（相対リンク遷移）。パス検証は呼び出し側で行う
      ...(FILE_TAB_DB_MODES.includes(tab.mode) &&
        typeof updates.filePath === 'string' && { filePath: updates.filePath }),
      ...(updates.completedAt !== undefined && {
        completedAt: updates.completedAt ? new Date(updates.completedAt) : null,
      }),
    },
  });

  return mapTab(updatedTab);
}

/** タブ名の最大文字数（trim 後） */
export const TAB_NAME_MAX_LENGTH = 50;

/**
 * タブ名を正規化する。空文字・null は「名前を外す」(null)。長すぎる・文字列でない場合は undefined（不正）
 */
export function normalizeTabName(name: unknown): string | null | undefined {
  if (name === null) return null;
  if (typeof name !== 'string') return undefined;
  const trimmed = name.trim();
  if (Array.from(trimmed).length > TAB_NAME_MAX_LENGTH) return undefined;
  return trimmed === '' ? null : trimmed;
}

// タブ名変更（null で名前を外す）。owner を渡すとその持ち主のタブに限る
export async function renameTab(
  tab_id: string,
  name: string | null,
  owner?: TabOwnerRef
): Promise<{ tab: Tab; owner: TabOwnerRef } | null> {
  if (!tab_id) return null;
  const tab = await prisma.tab.findFirst({
    where: { tabId: tab_id, ...(owner && ownerWhere(owner)) },
  });
  if (!tab) return null;
  const resolvedOwner = ownerOfTabRow(tab);
  if (!resolvedOwner) return null;
  const updated = await prisma.tab.update({ where: { tabId: tab_id }, data: { name } });
  return { tab: mapTab(updated), owner: resolvedOwner };
}

/**
 * エージェントのセッションタイトルから付く名前を保存する。
 * 変化したときだけ更新し、更新したタブの持ち主を返す（変化なし・タブなしは null）
 */
export async function setTabAutoName(
  tab_id: string,
  autoName: string
): Promise<TabOwnerRef | null> {
  const tab = await prisma.tab.findUnique({ where: { tabId: tab_id } });
  if (!tab || tab.autoName === autoName) return null;
  await prisma.tab.update({ where: { tabId: tab_id }, data: { autoName } });
  return ownerOfTabRow(tab);
}

// タブ削除（持ち主のタブに限る）
export async function deleteTab(owner: TabOwnerRef, tab_id: string): Promise<boolean> {
  const result = await prisma.tab.deleteMany({ where: { ...ownerWhere(owner), tabId: tab_id } });
  return result.count > 0;
}

/**
 * 持ち主の全タブを既読にする。
 * 「詳細を開く = 確認した」とみなすため、タブ単位ではなく持ち主単位で落とす。
 */
export async function markTabsRead(owner: TabOwnerRef): Promise<number> {
  const result = await prisma.tab.updateMany({
    // file タブの未読（エージェントが開いたファイル）はタブを開いた時だけ落とす
    where: { ...ownerWhere(owner), unread: true, mode: { notIn: FILE_TAB_DB_MODES } },
    data: { unread: false },
  });
  return result.count;
}

export type PrismaTab = {
  tabId: string;
  order: number;
  status: string;
  mode: string;
  todos: string | null;
  unread: boolean;
  agentSessionId: string | null;
  name: string | null;
  autoName: string | null;
  filePath: string | null;
  startedAt: Date;
  completedAt: Date | null;
  updatedAt: Date;
};

export function mapTab(tab: PrismaTab): Tab {
  return {
    tab_id: tab.tabId,
    order: tab.order,
    status: tab.status as Tab['status'],
    mode: normalizeTabMode(tab.mode),
    unread: tab.unread,
    todos: tab.todos ? JSON.parse(tab.todos) : [],
    agentSessionId: tab.agentSessionId ?? undefined,
    name: tab.name ?? undefined,
    autoName: tab.autoName ?? undefined,
    filePath: tab.filePath ?? undefined,
    startedAt: tab.startedAt.toISOString(),
    completedAt: tab.completedAt?.toISOString(),
    updatedAt: tab.updatedAt.toISOString(),
  };
}

/**
 * 指定したタブの実行中・入力待ちを idle に戻す。終了時に、このプロセスが止める PTY のタブだけに使う
 * （DB を共有する別のサーバーのタブには触れない）
 */
export async function resetTabStatuses(tabIds: string[]): Promise<number> {
  if (tabIds.length === 0) return 0;
  const result = await prisma.tab.updateMany({
    where: { tabId: { in: tabIds }, status: { in: ['running', 'waiting'] } },
    data: { status: 'idle' },
  });
  return result.count;
}
