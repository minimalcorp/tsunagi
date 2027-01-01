import type { TabOwnerKind } from '@minimalcorp/tsunagi-shared';

/** タブの持ち主（Space） */
export interface TabOwner {
  kind: TabOwnerKind;
  id: string;
  /** 作業ディレクトリ */
  cwd: string;
}

/** 詳細ページを持つもの。org（会社）はタブを持たず、画面だけがある（id は会社名） */
export interface PageOwner {
  kind: TabOwnerKind | 'org';
  id: string;
}

const PAGE_SEGMENT = { space: 'spaces', org: 'orgs' } as const;

/** 持ち主の API のベースパス（/api/spaces/:id） */
export function ownerApiPath(owner: Pick<TabOwner, 'kind' | 'id'>): string {
  return `/api${ownerPagePath(owner)}`;
}

/** 詳細ページのパス（/spaces/:id、/orgs/:org） */
export function ownerPagePath(owner: PageOwner): string {
  return `/${PAGE_SEGMENT[owner.kind]}/${encodeURIComponent(owner.id)}`;
}
