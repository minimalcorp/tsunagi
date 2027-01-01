'use client';

import { useState, useEffect, useCallback } from 'react';
import { Trash2 } from 'lucide-react';
import type { Repository } from '@minimalcorp/tsunagi-shared';
import { getRepoColor } from '@/lib/repo-colors';
import { apiUrl } from '@/lib/api-url';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/Dialog';

export function RepositoryManagement() {
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Repository | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const { data } = await fetch(apiUrl('/api/repos')).then((r) => r.json());
      setRepositories(data ?? []);
    } catch (error) {
      console.error('Failed to load repositories:', error);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleDelete = async () => {
    if (!deleteTarget) return;

    setIsDeleting(true);
    try {
      const res = await fetch(apiUrl(`/api/repos/${deleteTarget.owner}/${deleteTarget.repo}`), {
        method: 'DELETE',
      });

      if (!res.ok) throw new Error('Failed to delete repository');

      await loadData();
    } catch (error) {
      console.error('Failed to delete repository:', error);
    } finally {
      setIsDeleting(false);
      setDeleteTarget(null);
    }
  };

  if (repositories.length === 0) {
    return <div className="text-sm text-muted-foreground">No repositories yet.</div>;
  }

  return (
    <>
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(details) => {
          if (!details.open) setDeleteTarget(null);
        }}
        title="Delete Repository"
        message={
          deleteTarget
            ? `Delete ${deleteTarget.owner}/${deleteTarget.repo}? This removes its environment variables and everything under ~/.tsunagi/workspaces/${deleteTarget.owner}/${deleteTarget.repo}, including worktrees with uncommitted changes. Clones in Orgs are kept. This action cannot be undone.`
            : ''
        }
        confirmLabel={isDeleting ? 'Deleting...' : 'Delete'}
        cancelLabel="Cancel"
        onConfirm={handleDelete}
        variant="danger"
      />

      <div className="space-y-2">
        {repositories.map((repo) => {
          const repoKey = `${repo.owner}/${repo.repo}`;
          const color = getRepoColor(repo.owner, repo.repo);

          return (
            <div
              key={repo.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border p-3"
            >
              <span
                className={`inline-flex min-w-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${color.bg} ${color.text}`}
              >
                {repoKey}
              </span>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setDeleteTarget(repo)}
                className="text-muted-foreground hover:text-destructive"
                title="Delete repository"
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          );
        })}
      </div>
    </>
  );
}
