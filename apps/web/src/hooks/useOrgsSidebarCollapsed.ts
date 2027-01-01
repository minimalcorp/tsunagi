'use client';

import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'tsunagi:orgs-sidebar-collapsed';

const listeners = new Set<() => void>();
/** 保存できない環境でも開閉できるよう、今の画面の値を持つ */
let fallback = false;

function subscribe(listener: () => void) {
  listeners.add(listener);
  // 他のタブでの変更
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function read(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return fallback;
  }
}

function setCollapsed(collapsed: boolean) {
  fallback = collapsed;
  try {
    localStorage.setItem(STORAGE_KEY, String(collapsed));
  } catch {
    // 保存できなくても、今の画面の操作は妨げない
  }
  listeners.forEach((listener) => listener());
}

/** Orgs の会社一覧を閉じているか。ブラウザに保存し、全タブ・全会社で共有する */
export function useOrgsSidebarCollapsed() {
  const collapsed = useSyncExternalStore(subscribe, read, () => false);
  return { collapsed, setCollapsed };
}
