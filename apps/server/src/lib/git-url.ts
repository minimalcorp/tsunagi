/**
 * Git URLからowner/repoを抽出する。
 * 前後の空白・末尾のスラッシュ・www. など、コピペで紛れ込みがちな差異は吸収する。
 * 対応形式:
 *   https://github.com/owner/repo(.git)
 *   git@github.com:owner/repo(.git)
 *   ssh://git@github.com/owner/repo(.git)
 */
export function parseGitUrl(gitUrl: string): { owner: string; repo: string; url: string } | null {
  const normalized = gitUrl.trim().replace(/\/+$/, '');

  const patterns = [
    /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/,
    /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/,
    /^ssh:\/\/git@github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/,
  ];

  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match) return { owner: match[1], repo: match[2], url: normalized };
  }

  return null;
}

/** 認証が無くて失敗したときに出る git のメッセージ */
export function isGitAuthError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    message.includes('could not read username') ||
    message.includes('could not read password') ||
    message.includes('authentication failed') ||
    message.includes('terminal prompts disabled') ||
    message.includes('permission denied') ||
    // private repository に未認証でアクセスすると GitHub は 404 を返す
    message.includes('repository not found') ||
    message.includes('not found')
  );
}
