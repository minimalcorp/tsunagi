/**
 * 入れ子の Space（ディレクトリの親子関係）。パスはサーバーが realpath に揃えた絶対パス。
 * 親 = このディレクトリを含む他の Space（すべての祖先）。
 * 子 = このディレクトリの中の Space のうち、間に別の Space を挟まない直下のもの（孫はその子の下）
 */

interface PathItem {
  id: string;
  path: string;
}

/** child が parent の配下か（同じパスは含まない） */
export function isStrictlyInside(child: string, parent: string): boolean {
  const base = parent.endsWith('/') ? parent : `${parent}/`;
  return child !== parent && child.startsWith(base);
}

/** 祖先の Space（ルートに近い順） */
export function ancestorSpaces<T extends PathItem>(path: string, spaces: T[]): T[] {
  return spaces
    .filter((s) => isStrictlyInside(path, s.path))
    .sort((a, b) => a.path.length - b.path.length);
}

export interface SpaceTreeNode<T> {
  space: T;
  children: SpaceTreeNode<T>[];
}

/** path 配下の Space を、直下の子 → その子… の木にする（各階層はパス順） */
export function descendantTree<T extends PathItem>(path: string, spaces: T[]): SpaceTreeNode<T>[] {
  const inside = spaces.filter((s) => isStrictlyInside(s.path, path));
  const build = (parentPath: string): SpaceTreeNode<T>[] =>
    inside
      .filter(
        (s) =>
          isStrictlyInside(s.path, parentPath) &&
          // 間に別の Space を挟まない
          !inside.some(
            (mid) => isStrictlyInside(mid.path, parentPath) && isStrictlyInside(s.path, mid.path)
          )
      )
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((space) => ({ space, children: build(space.path) }));
  return build(path);
}

/** base からの相対パス（./docs/api） */
export function relativeFrom(base: string, path: string): string {
  return `.${path.slice(base.replace(/\/$/, '').length)}`;
}
