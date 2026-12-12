/**
 * 詳細ページのサイドバー（Task / Space）の並び順。
 * 状態や更新時刻では並べ替えない（実行中に行が動かないようにする）
 */

/** 大文字小文字を区別せず、数字は数値として比べる（task2 < task10） */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const compareText = collator.compare;

interface Titled {
  id: string;
  title: string;
}

/** タイトル順（同名は id 順で固定）。元の配列は変えない */
export function sortByTitle<T extends Titled>(items: T[]): T[] {
  return [...items].sort((a, b) => compareText(a.title, b.title) || a.id.localeCompare(b.id));
}

export interface RepoGroup<T> {
  repo: string;
  items: T[];
}

export interface OwnerGroup<T> {
  owner: string;
  repos: RepoGroup<T>[];
  count: number;
}

/** owner → repo でまとめ、それぞれ名前順、repo 内はタイトル順に並べる */
export function groupByOwnerRepo<T extends Titled & { owner: string; repo: string }>(
  items: T[]
): OwnerGroup<T>[] {
  const owners = new Map<string, Map<string, T[]>>();
  for (const item of items) {
    const repos = owners.get(item.owner) ?? new Map<string, T[]>();
    owners.set(item.owner, repos);
    repos.set(item.repo, [...(repos.get(item.repo) ?? []), item]);
  }
  return [...owners.entries()]
    .sort(([a], [b]) => compareText(a, b) || a.localeCompare(b))
    .map(([owner, repos]) => ({
      owner,
      count: [...repos.values()].reduce((sum, list) => sum + list.length, 0),
      repos: [...repos.entries()]
        .sort(([a], [b]) => compareText(a, b) || a.localeCompare(b))
        .map(([repo, list]) => ({ repo, items: sortByTitle(list) })),
    }));
}
