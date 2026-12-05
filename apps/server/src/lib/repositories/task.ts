import { prisma } from '../db.js';
import type { Task, Tab } from '@minimalcorp/tsunagi-shared';
import { getWorktreePath } from '../worktree-manager.js';

export type TxClient = Parameters<Parameters<(typeof prisma)['$transaction']>[0]>[0];

// タスク一覧取得（deleted: false のみデフォルト）
export async function getTasks(filter?: {
  includeDeleted?: boolean;
  status?: Task['status'] | Task['status'][];
  owner?: string;
  repo?: string;
  updatedBefore?: Date;
}): Promise<Task[]> {
  const tasks = await prisma.task.findMany({
    where: {
      ...(filter?.includeDeleted ? {} : { deletedAt: null }),
      ...(filter?.status && {
        status: Array.isArray(filter.status) ? { in: filter.status } : filter.status,
      }),
      ...(filter?.owner && { owner: filter.owner }),
      ...(filter?.repo && { repo: filter.repo }),
      ...(filter?.updatedBefore && { updatedAt: { lt: filter.updatedBefore } }),
    },
    include: {
      tabs: {
        orderBy: { order: 'asc' },
      },
    },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
  });

  return tasks.map((task) => mapTask(task));
}

// タスク取得
export async function getTask(id: string): Promise<Task | null> {
  const task = await prisma.task.findUnique({
    where: { id },
    include: {
      tabs: {
        orderBy: { order: 'asc' },
      },
    },
  });

  if (!task) return null;

  return mapTask(task);
}

// タスク作成
export async function createTask(
  task: Omit<Task, 'id' | 'deleted' | 'deletedAt' | 'createdAt' | 'updatedAt' | 'tabs'>,
  tx?: TxClient
): Promise<Task> {
  const client = tx ?? prisma;
  const newTask = await client.task.create({
    data: {
      status: task.status,
      title: task.title,
      description: task.description,
      owner: task.owner,
      repo: task.repo,
      branch: task.branch,
      baseBranch: task.baseBranch,
      repoId: task.repoId,
      pullRequestUrl: task.pullRequestUrl,
      effort: task.effort,
      order: task.order,
    },
    include: {
      tabs: true,
    },
  });

  return mapTask(newTask);
}

// タスク更新
export async function updateTask(
  id: string,
  updates: Partial<Omit<Task, 'id' | 'createdAt'>>
): Promise<Task | null> {
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) return null;

  const updatedTask = await prisma.task.update({
    where: { id },
    data: {
      ...(updates.status !== undefined && { status: updates.status }),
      ...(updates.title !== undefined && { title: updates.title }),
      ...(updates.description !== undefined && { description: updates.description }),
      ...(updates.branch !== undefined && { branch: updates.branch }),
      ...(updates.baseBranch !== undefined && { baseBranch: updates.baseBranch }),
      ...(updates.pullRequestUrl !== undefined && { pullRequestUrl: updates.pullRequestUrl }),
      ...(updates.effort !== undefined && { effort: updates.effort }),
      ...(updates.order !== undefined && { order: updates.order }),
    },
    include: {
      tabs: {
        orderBy: { order: 'asc' },
      },
    },
  });

  return mapTask(updatedTask);
}

/**
 * 同一リポジトリ内で指定order以上のタスクを+1ずらす（玉突き）。
 * クライアントへ tasks:reordered で通知できるよう、ずらしたタスクの新しい order を返す。
 */
export async function bumpOrder(
  scope: { owner: string; repo: string },
  targetOrder: number,
  excludeTaskId?: string,
  tx?: TxClient
): Promise<{ id: string; order: number }[]> {
  const client = tx ?? prisma;
  const where = {
    owner: scope.owner,
    repo: scope.repo,
    order: { gte: targetOrder },
    deletedAt: null,
    ...(excludeTaskId ? { id: { not: excludeTaskId } } : {}),
  };
  const targets = await client.task.findMany({ where, select: { id: true, order: true } });
  if (targets.length === 0) return [];
  await client.task.updateMany({
    where: { id: { in: targets.map((t) => t.id) } },
    data: { order: { increment: 1 } },
  });
  return targets.map((t) => ({ id: t.id, order: t.order + 1 }));
}

/**
 * 表示順を一括更新する（ボードの1列分の並び替え）。
 * 渡された id の並びをそのまま order 0..n-1 に割り当てるため、玉突き処理は不要。
 */
export async function reorderTasks(taskIds: string[]): Promise<void> {
  await prisma.$transaction(
    taskIds.map((id, index) => prisma.task.update({ where: { id }, data: { order: index } }))
  );
}

// タスク論理削除
export async function deleteTask(id: string): Promise<boolean> {
  try {
    await prisma.task.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    return true;
  } catch {
    return false;
  }
}

// ============================================
// タブCRUD操作
// ============================================

/** File Viewer タブの DB 上の mode（旧 'markdown' を含む。読み出し時は 'file' に正規化する） */
const FILE_TAB_DB_MODES = ['file', 'markdown'];

/** 廃止したローカルLLM（Claude Code）タブの DB 上の mode。読み出し時は 'claude' に正規化する */
const LEGACY_LOCAL_LLM_DB_MODES = ['local', 'ollama', 'lmstudio'];

function normalizeTabMode(mode: string): Tab['mode'] {
  if (FILE_TAB_DB_MODES.includes(mode)) return 'file';
  if (LEGACY_LOCAL_LLM_DB_MODES.includes(mode)) return 'claude';
  return mode as Tab['mode'];
}

// タブ作成
export async function createTab(
  taskId: string,
  mode: Tab['mode'] = 'claude',
  options: { filePath?: string; unread?: boolean } = {}
): Promise<Tab | null> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: { tabs: true },
  });

  if (!task) return null;

  // orderを決定（既存タブの最大値+1）
  const maxOrder = task.tabs.reduce((max, tab) => Math.max(max, tab.order), 0);
  const order = maxOrder + 1;

  const tabId = crypto.randomUUID();

  const newTab = await prisma.tab.create({
    data: {
      tabId,
      taskId,
      order,
      status: 'idle',
      mode,
      filePath: options.filePath ?? null,
      unread: options.unread ?? false,
      startedAt: new Date(),
    },
  });

  return mapTab(newTab);
}

// タブ取得
export async function getTab(taskId: string, tab_id: string): Promise<Tab | null> {
  const tab = await prisma.tab.findFirst({
    where: { taskId, tabId: tab_id },
  });

  if (!tab) return null;

  return mapTab(tab);
}

// タブ更新
export async function updateTab(
  taskId: string,
  tab_id: string,
  updates: Partial<Omit<Tab, 'tab_id' | 'order' | 'startedAt'>>
): Promise<Tab | null> {
  const tab = await prisma.tab.findFirst({
    where: { taskId, tabId: tab_id },
  });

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

// タブ名変更（null で名前を外す）。taskId を渡すとそのタスクのタブに限る
export async function renameTab(
  tab_id: string,
  name: string | null,
  taskId?: string
): Promise<{ tab: Tab; taskId: string } | null> {
  if (!tab_id) return null;
  const tab = await prisma.tab.findFirst({ where: { tabId: tab_id, ...(taskId && { taskId }) } });
  if (!tab) return null;
  const updated = await prisma.tab.update({ where: { tabId: tab_id }, data: { name } });
  return { tab: mapTab(updated), taskId: updated.taskId };
}

/**
 * エージェントのセッションタイトルから付く名前を保存する。
 * 変化したときだけ更新し、更新したタブの taskId を返す（変化なし・タブなしは null）
 */
export async function setTabAutoName(tab_id: string, autoName: string): Promise<string | null> {
  const tab = await prisma.tab.findUnique({ where: { tabId: tab_id } });
  if (!tab || tab.autoName === autoName) return null;
  await prisma.tab.update({ where: { tabId: tab_id }, data: { autoName } });
  return tab.taskId;
}

// タブ削除
export async function deleteTab(taskId: string, tab_id: string): Promise<boolean> {
  try {
    const tab = await prisma.tab.findFirst({
      where: { taskId, tabId: tab_id },
    });

    if (!tab) return false;

    await prisma.tab.delete({ where: { tabId: tab_id } });

    return true;
  } catch {
    return false;
  }
}

/**
 * タスク配下の全タブを既読にする。
 * 「タスク詳細を開く = 確認した」とみなすため、タブ単位ではなくタスク単位で落とす。
 */
export async function markTaskTabsRead(taskId: string): Promise<number> {
  const result = await prisma.tab.updateMany({
    // file タブの未読（エージェントが開いたファイル）はタブを開いた時だけ落とす
    where: { taskId, unread: true, mode: { notIn: FILE_TAB_DB_MODES } },
    data: { unread: false },
  });
  return result.count;
}

// ============================================
// Claude Tool関数（タスクワークフロー用）
// ============================================

/**
 * タスクステータスを遷移させる
 */
export async function transitionTaskStatus(
  taskId: string,
  newStatus: Task['status'],
  data?: { pullRequestUrl?: string }
): Promise<Task | null> {
  return updateTask(taskId, {
    status: newStatus,
    ...(data?.pullRequestUrl && { pullRequestUrl: data.pullRequestUrl }),
  });
}

/**
 * タスクを完了する
 */
export async function completeTask(taskId: string): Promise<Task | null> {
  const task = await getTask(taskId);

  if (!task) {
    throw new Error(`Task not found: ${taskId}`);
  }

  return updateTask(taskId, {
    status: 'done',
  });
}

// ============================================
// 内部ヘルパー
// ============================================

type PrismaTask = {
  id: string;
  title: string;
  description: string;
  status: string;
  owner: string;
  repo: string;
  branch: string;
  baseBranch: string;
  repoId: string;
  pullRequestUrl: string | null;
  effort: number | null;
  order: number;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  tabs: PrismaTab[];
};

type PrismaTab = {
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

function mapTask(task: PrismaTask): Task {
  return {
    id: task.id,
    status: task.status as Task['status'],
    title: task.title,
    description: task.description,
    owner: task.owner,
    repo: task.repo,
    branch: task.branch,
    baseBranch: task.baseBranch,
    repoId: task.repoId,
    // 派生値。REST / Socket.IO の全経路で必ず含める（欠けるとタブの cwd が既定ディレクトリに化ける）
    worktreePath: getWorktreePath(task.owner, task.repo, task.branch),
    pullRequestUrl: task.pullRequestUrl ?? undefined,
    effort: task.effort ?? undefined,
    order: task.order,
    deletedAt: task.deletedAt?.toISOString(),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    tabs: task.tabs.map((tab) => mapTab(tab)),
  };
}

function mapTab(tab: PrismaTab): Tab {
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
