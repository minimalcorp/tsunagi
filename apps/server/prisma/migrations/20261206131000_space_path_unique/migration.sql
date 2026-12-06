-- DropIndex
DROP INDEX "spaces_path_idx";

-- CreateIndex
CREATE UNIQUE INDEX "spaces_path_key" ON "spaces"("path") WHERE deleted_at IS NULL;

