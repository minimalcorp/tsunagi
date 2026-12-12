import { promises as fs } from 'fs';
import * as path from 'path';
import { getTsunagiDataDir } from './data-path.js';

/** キャッシュがこれより古ければ、キャッシュを返しつつ裏で取り直す */
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
/** 取得に失敗した owner は、この間 GitHub に問い合わせない */
const FAILURE_BACKOFF_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** GitHub のユーザー名・Organization 名の形式（パスに使うため厳密に検証する） */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export interface OwnerAvatar {
  data: Buffer;
  contentType: string;
}

interface CacheMeta {
  contentType: string;
  fetchedAt: number;
}

const inflight = new Map<string, Promise<OwnerAvatar | null>>();
const failedAt = new Map<string, number>();

export function isValidOwner(owner: string): boolean {
  return OWNER_PATTERN.test(owner);
}

function cacheDir(): string {
  return path.join(getTsunagiDataDir(), 'cache', 'avatars');
}

/** 大文字小文字違いの owner を同じキャッシュにする（GitHub は区別しない） */
function cachePaths(owner: string) {
  const base = path.join(cacheDir(), owner.toLowerCase());
  return { image: `${base}.img`, meta: `${base}.json` };
}

async function readCache(owner: string): Promise<(OwnerAvatar & { fetchedAt: number }) | null> {
  const paths = cachePaths(owner);
  try {
    const meta = JSON.parse(await fs.readFile(paths.meta, 'utf8')) as CacheMeta;
    if (!ALLOWED_TYPES.has(meta.contentType) || typeof meta.fetchedAt !== 'number') return null;
    const data = await fs.readFile(paths.image);
    return { data, contentType: meta.contentType, fetchedAt: meta.fetchedAt };
  } catch {
    return null;
  }
}

async function writeCache(owner: string, avatar: OwnerAvatar): Promise<void> {
  const paths = cachePaths(owner);
  await fs.mkdir(cacheDir(), { recursive: true });
  // 読み込み中に半端なファイルを見せないよう、一時ファイルに書いてから置き換える
  const meta: CacheMeta = { contentType: avatar.contentType, fetchedAt: Date.now() };
  await fs.writeFile(`${paths.image}.tmp`, avatar.data);
  await fs.rename(`${paths.image}.tmp`, paths.image);
  await fs.writeFile(`${paths.meta}.tmp`, JSON.stringify(meta));
  await fs.rename(`${paths.meta}.tmp`, paths.meta);
}

async function fetchFromGitHub(owner: string): Promise<OwnerAvatar | null> {
  try {
    // avatars.githubusercontent.com へリダイレクトされる
    const res = await fetch(`https://github.com/${owner}.png?size=64`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!ALLOWED_TYPES.has(contentType)) return null;
    return { data: Buffer.from(await res.arrayBuffer()), contentType };
  } catch {
    // オフライン・タイムアウト等
    return null;
  }
}

/** GitHub から取り直してキャッシュする。同じ owner の同時取得は1つにまとめる */
function refresh(owner: string): Promise<OwnerAvatar | null> {
  const key = owner.toLowerCase();
  const running = inflight.get(key);
  if (running) return running;

  const task = (async () => {
    const avatar = await fetchFromGitHub(owner);
    if (!avatar) {
      failedAt.set(key, Date.now());
      return null;
    }
    failedAt.delete(key);
    await writeCache(owner, avatar).catch(() => {
      // 保存できなくても今回の表示には使える
    });
    return avatar;
  })().finally(() => inflight.delete(key));

  inflight.set(key, task);
  return task;
}

function recentlyFailed(owner: string): boolean {
  const at = failedAt.get(owner.toLowerCase());
  return at !== undefined && Date.now() - at < FAILURE_BACKOFF_MS;
}

/**
 * owner のアバター画像。期限の判定は画像が要求された時（ブラウザで表示した時）だけ行う。
 * - キャッシュあり: そのまま返す。期限切れなら裏で取り直す（失敗したら古い画像を使い続ける）
 * - キャッシュなし: GitHub から取得してキャッシュする。失敗したら null
 */
export async function getOwnerAvatar(owner: string): Promise<OwnerAvatar | null> {
  const cached = await readCache(owner);
  if (cached) {
    if (Date.now() - cached.fetchedAt > REFRESH_AFTER_MS && !recentlyFailed(owner)) {
      void refresh(owner);
    }
    return { data: cached.data, contentType: cached.contentType };
  }
  if (recentlyFailed(owner)) return null;
  return refresh(owner);
}
