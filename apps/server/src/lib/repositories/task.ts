import { prisma } from '../db.js';
import type { Task } from '@minimalcorp/tsunagi-shared';
import { getWorktreePath } from '../worktree-manager.js';
import { mapTab, type PrismaTab } from './tab.js';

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
