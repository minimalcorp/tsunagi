import type { Space } from '@minimalcorp/tsunagi-shared';
import { prisma } from '../db.js';
import { mapTab, type PrismaTab } from './tab.js';

const withTabs = { tabs: { orderBy: { order: 'asc' as const } } };

/** 未削除の Space 一覧 */
export async function getSpaces(): Promise<Space[]> {
  const rows = await prisma.space.findMany({
    where: { deletedAt: null },
    include: withTabs,
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(mapSpace);
}

/** Space を取得（論理削除済みも返す。呼び出し側で deletedAt を見る） */
export async function getSpace(id: string): Promise<Space | null> {
  const row = await prisma.space.findUnique({ where: { id }, include: withTabs });
  return row ? mapSpace(row) : null;
}

/** 未削除の Space のうち、path が一致するもの */
export async function findSpaceByPath(realPath: string): Promise<Space | null> {
  const row = await prisma.space.findFirst({
    where: { path: realPath, deletedAt: null },
    include: withTabs,
  });
  return row ? mapSpace(row) : null;
}

export async function createSpace(data: {
  title: string;
  description?: string;
  status: Space['status'];
  path: string;
}): Promise<Space> {
  const row = await prisma.space.create({
    data: {
      title: data.title,
      description: data.description ?? '',
      status: data.status,
      path: data.path,
    },
    include: withTabs,
  });
  return mapSpace(row);
}

export async function updateSpace(
  id: string,
  updates: Partial<Pick<Space, 'title' | 'description' | 'status' | 'path'>>
): Promise<Space | null> {
  const existing = await prisma.space.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return null;
  const row = await prisma.space.update({
    where: { id },
    data: {
      ...(updates.title !== undefined && { title: updates.title }),
      ...(updates.description !== undefined && { description: updates.description }),
      ...(updates.status !== undefined && { status: updates.status }),
      ...(updates.path !== undefined && { path: updates.path }),
    },
    include: withTabs,
  });
  return mapSpace(row);
}

/**
 * Space を論理削除する。タブと編集したファイルの記録は消す（ディレクトリには触れない）。
 * 削除したタブの ID を返す（呼び出し側で PTY を止める）
 */
export async function deleteSpace(id: string): Promise<string[] | null> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.space.findUnique({ where: { id }, select: { id: true } });
    if (!existing) return null;
    // 先に削除済みにしてから、消すタブを同じトランザクション内で集める
    await tx.space.update({ where: { id }, data: { deletedAt: new Date() } });
    const tabs = await tx.tab.findMany({ where: { spaceId: id }, select: { tabId: true } });
    await tx.tab.deleteMany({ where: { spaceId: id } });
    await tx.editedFile.deleteMany({ where: { spaceId: id } });
    return tabs.map((t) => t.tabId);
  });
}

type PrismaSpace = {
  id: string;
  title: string;
  description: string;
  status: string;
  path: string;
  order: number;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  tabs: PrismaTab[];
};

function mapSpace(row: PrismaSpace): Space {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status as Space['status'],
    path: row.path,
    order: row.order,
    deletedAt: row.deletedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    tabs: row.tabs.map(mapTab),
  };
}
