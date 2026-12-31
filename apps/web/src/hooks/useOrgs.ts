'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { OrgsState } from '@minimalcorp/tsunagi-shared';
import { requestData } from '@/components/settings/settings-ui';
import { getSharedSocket } from '@/lib/socket';

interface OrgsSnapshot extends OrgsState {
  hasLoaded: boolean;
}

const EMPTY: OrgsSnapshot = { hubRoot: '', orgs: [], hasLoaded: false };

/** ヘッダーと Orgs の画面で同じものを見るため、画面全体で 1 つだけ持つ */
let snapshot = EMPTY;
let started = false;
const listeners = new Set<() => void>();

export function setOrgsState(state: OrgsState) {
  snapshot = { ...state, hasLoaded: true };
  listeners.forEach((listener) => listener());
}

export async function reloadOrgs(): Promise<void> {
  try {
    setOrgsState(await requestData<OrgsState>('/api/orgs'));
  } catch (error) {
    console.error('Failed to load orgs:', error);
  }
}

function start() {
  if (started) return;
  started = true;
  const socket = getSharedSocket();
  socket.on('orgs:changed', setOrgsState);
  // 切れている間の変化を取りこぼさないよう、つながるたびに取り直す
  socket.on('connect', () => void reloadOrgs());
  void reloadOrgs();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 会社の一覧と、返事を待っているセッションの数（変わるとサーバーから届く） */
export function useOrgs(): OrgsSnapshot {
  useEffect(start, []);
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY
  );
}
