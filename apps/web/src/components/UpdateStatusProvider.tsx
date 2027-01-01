'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { RestartBlocker, UpdateStatus } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { getSharedSocket } from '@/lib/socket';
import { toaster } from '@/lib/toaster';

/** 再起動の要求結果。実行中の Space があれば blockers を返し、再起動しない */
export type RestartResult = { ok: true } | { ok: false; blockers: RestartBlocker[] };

/**
 * 更新を適用する再起動の段階。
 * - idle: 再起動していない
 * - stopping: 再起動を要求した（今のバージョンが終了処理中。socket はまだつながっている）
 * - starting: サーバーが落ちた（新しいバージョンが起動中）
 * - complete: 新しいバージョンで戻ってきた（画面を読み直す前）
 */
export type UpdatePhase = 'idle' | 'stopping' | 'starting' | 'complete';

interface UpdateStatusContextValue {
  status: UpdateStatus | null;
  phase: UpdatePhase;
  /** 更新を適用するため再起動中（phase が idle 以外） */
  restarting: boolean;
  /** npm の最新バージョンを今すぐ確認する。失敗時は Error を投げる */
  checkNow: () => Promise<void>;
  /** インストール済みの新しいバージョンを再起動で適用する。失敗時は Error を投げる */
  restart: () => Promise<RestartResult>;
}

const UpdateStatusContext = createContext<UpdateStatusContextValue>({
  status: null,
  phase: 'idle',
  restarting: false,
  checkNow: async () => {},
  restart: async () => ({ ok: true }),
});

async function fetchStatus(): Promise<UpdateStatus | null> {
  try {
    const res = await fetch(apiUrl('/api/version'));
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: UpdateStatus };
    return json.data ?? null;
  } catch {
    return null;
  }
}

/**
 * npm の最新バージョンとの比較結果と自動更新の状態を全画面に配る。
 * root layout に1つだけ置き、ページ遷移で再取得・再接続しない。
 */
export function UpdateStatusProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [phase, setPhaseState] = useState<UpdatePhase>('idle');
  // socket のハンドラから今の段階を読むため、state と同時に更新する
  const phaseRef = useRef<UpdatePhase>('idle');
  const setPhase = useCallback((next: UpdatePhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);
  // このページを読み込んだ時点で動いていたバージョン
  const loadedVersionRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    const applyStatus = (next: UpdateStatus) => {
      if (loadedVersionRef.current === undefined) loadedVersionRef.current = next.current;
      // 新しいバージョンで起動し直した: 画面の JS も新しいバージョンのものに読み直す。
      // この画面で更新を見守っていた場合は、完了の表示（UpdateOverlay）を経てから読み直す
      if (next.current !== loadedVersionRef.current) {
        if (phaseRef.current === 'idle') window.location.reload();
        else setPhase('complete');
        return;
      }
      setStatus(next);
    };

    const socket = getSharedSocket();
    const onRestarting = () => {
      if (phaseRef.current === 'idle') setPhase('stopping');
    };
    const onDisconnect = () => {
      if (phaseRef.current === 'stopping') setPhase('starting');
    };
    // 初回と再起動後の再接続で最新の状態を取り直す。同じバージョンのまま戻った場合は
    // 起動に失敗してロールバックしたため、再起動中の表示をやめる
    const refresh = () => {
      void fetchStatus().then((next) => {
        if (cancelled || !next) return;
        const target = next.autoUpdate.version ?? next.latest;
        applyStatus(next);
        if (phaseRef.current === 'stopping' || phaseRef.current === 'starting') {
          setPhase('idle');
          toaster.create({
            type: 'error',
            title: 'Update failed',
            description: `${target ? `v${target} could not start. ` : ''}Restored v${next.current}.`,
          });
        }
      });
    };
    socket.on('version:status', applyStatus);
    // 他の画面から再起動された場合も含めて、再起動中の表示に切り替える
    socket.on('version:restarting', onRestarting);
    socket.on('disconnect', onDisconnect);
    socket.on('connect', refresh);
    // 共有 socket が既に接続済みなら connect は来ないので、ここで取りに行く
    if (socket.connected) refresh();

    return () => {
      cancelled = true;
      socket.off('version:status', applyStatus);
      socket.off('version:restarting', onRestarting);
      socket.off('disconnect', onDisconnect);
      socket.off('connect', refresh);
    };
  }, [setPhase]);

  const checkNow = useCallback(async () => {
    const res = await fetch(apiUrl('/api/version/check'), { method: 'POST' });
    const json = (await res.json().catch(() => null)) as {
      data?: UpdateStatus;
      error?: string;
    } | null;
    if (!res.ok || !json?.data) {
      throw new Error(json?.error ?? `HTTP ${res.status}`);
    }
    setStatus(json.data);
  }, []);

  const restart = useCallback(async (): Promise<RestartResult> => {
    const res = await fetch(apiUrl('/api/version/restart'), { method: 'POST' });
    const json = (await res.json().catch(() => null)) as {
      data?: { blockers?: RestartBlocker[] };
      error?: string;
    } | null;
    if (res.status === 409) {
      return { ok: false, blockers: json?.data?.blockers ?? [] };
    }
    if (!res.ok) {
      throw new Error(json?.error ?? `HTTP ${res.status}`);
    }
    if (phaseRef.current === 'idle') setPhase('stopping');
    return { ok: true };
  }, [setPhase]);

  return (
    <UpdateStatusContext.Provider
      value={{ status, phase, restarting: phase !== 'idle', checkNow, restart }}
    >
      {children}
    </UpdateStatusContext.Provider>
  );
}

/** 未取得なら null */
export function useUpdateStatus(): UpdateStatus | null {
  return useContext(UpdateStatusContext).status;
}

/** 更新を適用する再起動の段階 */
export function useUpdatePhase(): UpdatePhase {
  return useContext(UpdateStatusContext).phase;
}

/** 手動で更新を確認する関数 */
export function useCheckForUpdate(): () => Promise<void> {
  return useContext(UpdateStatusContext).checkNow;
}

/** 再起動中かどうかと、再起動で更新を適用する関数 */
export function useRestartToUpdate(): {
  restarting: boolean;
  restart: () => Promise<RestartResult>;
} {
  const { restarting, restart } = useContext(UpdateStatusContext);
  return { restarting, restart };
}
