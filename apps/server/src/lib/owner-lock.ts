import type { TabOwnerRef } from './repositories/tab.js';

/**
 * タブの持ち主（Task / Space）単位の排他。サーバーは 1 プロセスなので、メモリ上の待ち行列で直列化する。
 * 「持ち主の削除・パス変更」と「タブ作成・PTY 起動」を同時に走らせないために使う
 * （削除の最中に作られたタブや PTY が残らないように）
 */
const tails = new Map<string, Promise<unknown>>();

export async function withOwnerLock<T>(ref: TabOwnerRef, fn: () => Promise<T>): Promise<T> {
  const key = `${ref.kind}:${ref.id}`;
  const previous = tails.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  tails.set(key, tail);
  try {
    return await run;
  } finally {
    if (tails.get(key) === tail) tails.delete(key);
  }
}
