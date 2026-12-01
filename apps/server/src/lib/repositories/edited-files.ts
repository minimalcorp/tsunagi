import { prisma } from '../db.js';

export interface EditedFileRecord {
  path: string;
  tabId: string;
  editedAt: Date;
}

/** タブ（エージェントのセッション）が編集したファイルを、タブの属するタスクに記録する */
export async function recordEditedFiles(tabId: string, paths: string[]): Promise<number> {
  if (paths.length === 0) return 0;
  const tab = await prisma.tab.findUnique({ where: { tabId }, select: { taskId: true } });
  if (!tab) return 0;
  const editedAt = new Date();
  await prisma.$transaction(
    [...new Set(paths)].map((path) =>
      prisma.editedFile.upsert({
        where: { taskId_path: { taskId: tab.taskId, path } },
        create: { taskId: tab.taskId, tabId, path, editedAt },
        update: { tabId, editedAt },
      })
    )
  );
  return paths.length;
}

/** タスクで編集されたファイル（編集が新しい順） */
export async function listEditedFiles(taskId: string, limit: number): Promise<EditedFileRecord[]> {
  return prisma.editedFile.findMany({
    where: { taskId },
    orderBy: { editedAt: 'desc' },
    take: limit,
    select: { path: true, tabId: true, editedAt: true },
  });
}
