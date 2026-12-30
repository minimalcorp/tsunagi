const KEY = 'tsunagi:last-org';

/** 最後に開いた会社。/orgs を開いたときに使う */
export function readLastOrg(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberLastOrg(org: string): void {
  try {
    localStorage.setItem(KEY, org);
  } catch {
    // 保存できなくても画面の操作は妨げない
  }
}
