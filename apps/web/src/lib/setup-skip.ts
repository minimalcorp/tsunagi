const KEY = 'tsunagi:setup-skipped';

/** 準備（/setup）を飛ばしたか。飛ばした後は、初回でも自動では開かない */
export function isSetupSkipped(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    return false;
  }
}

export function skipSetup(): void {
  try {
    localStorage.setItem(KEY, 'true');
  } catch {
    // 保存できなくても画面の操作は妨げない
  }
}
