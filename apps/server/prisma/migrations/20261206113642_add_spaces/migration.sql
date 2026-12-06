-- CreateTable
CREATE TABLE "spaces" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "deleted_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_edited_files" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "task_id" TEXT,
    "space_id" TEXT,
    "tab_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "edited_at" DATETIME NOT NULL,
    CONSTRAINT "edited_files_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "edited_files_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_edited_files" ("edited_at", "id", "path", "tab_id", "task_id") SELECT "edited_at", "id", "path", "tab_id", "task_id" FROM "edited_files";
DROP TABLE "edited_files";
ALTER TABLE "new_edited_files" RENAME TO "edited_files";
CREATE INDEX "edited_files_task_id_edited_at_idx" ON "edited_files"("task_id", "edited_at");
CREATE INDEX "edited_files_space_id_edited_at_idx" ON "edited_files"("space_id", "edited_at");
CREATE UNIQUE INDEX "edited_files_task_id_path_key" ON "edited_files"("task_id", "path");
CREATE UNIQUE INDEX "edited_files_space_id_path_key" ON "edited_files"("space_id", "path");
CREATE TABLE "new_tabs" (
    "tab_id" TEXT NOT NULL PRIMARY KEY,
    "task_id" TEXT,
    "space_id" TEXT,
    "order" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'claude',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" DATETIME NOT NULL,
    "completed_at" DATETIME,
    "todos" TEXT DEFAULT '[]',
    "unread" BOOLEAN NOT NULL DEFAULT false,
    "agent_session_id" TEXT,
    "name" TEXT,
    "auto_name" TEXT,
    "file_path" TEXT,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "tabs_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tabs_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_tabs" ("agent_session_id", "auto_name", "completed_at", "created_at", "file_path", "mode", "name", "order", "started_at", "status", "tab_id", "task_id", "todos", "unread", "updated_at") SELECT "agent_session_id", "auto_name", "completed_at", "created_at", "file_path", "mode", "name", "order", "started_at", "status", "tab_id", "task_id", "todos", "unread", "updated_at" FROM "tabs";
DROP TABLE "tabs";
ALTER TABLE "new_tabs" RENAME TO "tabs";
CREATE INDEX "tabs_task_id_idx" ON "tabs"("task_id");
CREATE INDEX "tabs_space_id_idx" ON "tabs"("space_id");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "spaces_path_idx" ON "spaces"("path");

-- CreateIndex
CREATE INDEX "spaces_deleted_at_idx" ON "spaces"("deleted_at");
