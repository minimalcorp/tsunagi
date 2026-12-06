import { prisma } from '../db.js';
import { ownerOfTabRow, ownerWhere, type TabOwnerRef } from './tab.js';

export interface EditedFileRecord {
  path: string;
  tabId: string;
  editedAt: Date;
}

/** タブ（エージェントのセッション）が編集したファイルを、タブの持ち主（Task / Space）に記録する */
export async function recordEditedFiles(tabId: string, paths: string[]): Promise<number> {
  if (paths.length === 0) return 0;
  const tab = await prisma.tab.findUnique({
    where: { tabId },
    select: { taskId: true, spaceId: true },
  });
  const owner = tab ? ownerOfTabRow(tab) : null;
  if (!owner) return 0;
  const editedAt = new Date();
  await prisma.$transaction(
    [...new Set(paths)].map((path) =>
      owner.kind === 'task'
        ? prisma.editedFile.upsert({
            where: { taskId_path: { taskId: owner.id, path } },
            create: { taskId: owner.id, tabId, path, editedAt },
            update: { tabId, editedAt },
          })
        : prisma.editedFile.upsert({
            where: { spaceId_path: { spaceId: owner.id, path } },
            create: { spaceId: owner.id, tabId, path, editedAt },
            update: { tabId, editedAt },
          })
    )
  );
  return paths.length;
}

/** 持ち主で編集されたファイル（編集が新しい順） */
export async function listEditedFiles(
  owner: TabOwnerRef,
  limit: number
): Promise<EditedFileRecord[]> {
  return prisma.editedFile.findMany({
    where: ownerWhere(owner),
    orderBy: { editedAt: 'desc' },
    take: limit,
    select: { path: true, tabId: true, editedAt: true },
  });
}
