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

/** 詳細ページを持つもの。org（会社）はタブを持たず、画面だけがある（id は会社名） */
export interface PageOwner {
  kind: TabOwnerKind | 'org';
  id: string;
}

const PAGE_SEGMENT = { task: 'tasks', space: 'spaces', org: 'orgs' } as const;

/** 持ち主の API のベースパス（/api/tasks/:id または /api/spaces/:id） */
export function ownerApiPath(owner: Pick<TabOwner, 'kind' | 'id'>): string {
  return `/api${ownerPagePath(owner)}`;
}

/** 詳細ページのパス（/tasks/:id、/spaces/:id、/orgs/:org） */
export function ownerPagePath(owner: PageOwner): string {
  return `/${PAGE_SEGMENT[owner.kind]}/${encodeURIComponent(owner.id)}`;
}
