/** 大文字小文字を区別せず、数字は数値として比べる（space2 < space10） */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

interface Titled {
  id: string;
  title: string;
}

/**
 * タイトル順（同名は id 順で固定）。元の配列は変えない。
 * 一覧は状態や更新時刻では並べ替えない（実行中に行が動かないようにする）
 */
export function sortByTitle<T extends Titled>(items: T[]): T[] {
  return [...items].sort((a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id));
}
