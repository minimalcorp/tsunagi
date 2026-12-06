import type { TabOwnerKind } from '@minimalcorp/tsunagi-shared';

/**
 * タブの持ち主（Task / Space）。タブ UI（TerminalPanel 等）は持ち主の種類によらず共通で、
 * API のパス・ファイル一覧の対象だけがこれで変わる
 */
export interface TabOwner {
  kind: TabOwnerKind;
  id: string;
  /** 作業ディレクトリ（Task: worktree / Space: Space のディレクトリ） */
  cwd: string;
}

/** 持ち主の API のベースパス（/api/tasks/:id または /api/spaces/:id） */
export function ownerApiPath(owner: Pick<TabOwner, 'kind' | 'id'>): string {
  return `/api${ownerPagePath(owner)}`;
}

/** 持ち主の詳細ページのパス（/tasks/:id または /spaces/:id） */
export function ownerPagePath(owner: Pick<TabOwner, 'kind' | 'id'>): string {
  return `/${owner.kind === 'task' ? 'tasks' : 'spaces'}/${encodeURIComponent(owner.id)}`;
}
