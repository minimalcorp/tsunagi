-- CreateTable
-- エージェントが Write / Edit / apply_patch 等で編集したファイル（File Viewer の一覧用）
CREATE TABLE "edited_files" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "task_id" TEXT NOT NULL,
    "tab_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "edited_at" DATETIME NOT NULL,
    CONSTRAINT "edited_files_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "edited_files_task_id_path_key" ON "edited_files"("task_id", "path");

-- CreateIndex
CREATE INDEX "edited_files_task_id_edited_at_idx" ON "edited_files"("task_id", "edited_at");
