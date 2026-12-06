/**
 * 通知を出すウィンドウを 1 つに決める。サーバーは通知のイベントを全てのウィンドウ・タブに送るため、
 * 同じブラウザで tsunagi を複数開いていると、そのままでは同じ通知が開いている数だけ出る。
 *
 * Web Locks のロックを持つウィンドウだけが通知する。開いた（表示された）ウィンドウ・フォーカスや操作をした
 * ウィンドウがロックを奪うので、担当は最後に開いた・操作したウィンドウになる（通知のクリックでそのウィンドウが前に出る）。
 * ロックを持つウィンドウが閉じると、待っている他のウィンドウに自動で移る。
 * フォーカス中のウィンドウは必ず担当なので、「見ている Task / Space は通知しない」の判定は担当のウィンドウだけでよい
 */

const LOCK_NAME = 'tsunagi:notifications';

export interface NotificationLeader {
  isLeader(): boolean;
  stop(): void;
}

export function startNotificationLeader(): NotificationLeader {
  // Web Locks が無い環境（古いブラウザ）では各ウィンドウが通知する
  if (!('locks' in navigator)) return { isLeader: () => true, stop: () => {} };

  let leader = false;
  /** ロックを奪う要求を出し、まだ通っていない（続く操作で何度も奪い直さない） */
  let stealing = false;
  let stopped = false;
  /** 今のロックの要求（待っている・持っている）。中断するとロックを手放す */
  let current: AbortController | null = null;

  const acquire = (steal: boolean) => {
    if (stopped) return;
    current?.abort();
    const controller = new AbortController();
    current = controller;
    stealing = steal;
    // steal と signal は併用できない（奪う要求は待たずに通るので、中断できなくてよい）。
    // どちらの場合も、持っている間は controller の中断で手放す
    const options: LockOptions = steal ? { steal: true } : { signal: controller.signal };
    navigator.locks
      .request(LOCK_NAME, options, () => {
        leader = true;
        stealing = false;
        // 中断（別の要求への切り替え・終了）まで持ち続ける
        return new Promise<void>((resolve) => {
          controller.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      })
      .catch(() => {
        // 他のウィンドウに奪われた。次の担当として並び直す
        if (current === controller) {
          leader = false;
          acquire(false);
        }
      })
      .finally(() => {
        if (current === controller) leader = stealing = false;
      });
  };

  const takeOver = () => {
    if (!leader && !stealing) acquire(true);
  };
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') takeOver();
  };
  /** 担当を奪うきっかけ（読み込み中は hasFocus が false のことがあるため、操作も見る） */
  const ACTIVITY_EVENTS = ['focus', 'pointerdown', 'keydown'] as const;

  // 前面で開いたウィンドウは担当になる。裏で開いたタブは並んで待つ
  acquire(document.visibilityState === 'visible');
  for (const name of ACTIVITY_EVENTS) window.addEventListener(name, takeOver, true);
  document.addEventListener('visibilitychange', handleVisibility);

  return {
    isLeader: () => leader,
    stop: () => {
      stopped = true;
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, takeOver, true);
      document.removeEventListener('visibilitychange', handleVisibility);
      current?.abort();
      leader = false;
    },
  };
}
