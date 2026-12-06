'use client';

import { useEffect, useSyncExternalStore } from 'react';

export type TasksView = 'board' | 'list';

const KEY = 'tsunagi:last-tasks-view';
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function read(): TasksView {
  try {
    return localStorage.getItem(KEY) === 'list' ? 'list' : 'board';
  } catch {
    return 'board';
  }
}

/** Tasks で最後に開いた表示（Board / List）。Spaces から Tasks へ戻る時に使う */
export function useLastTasksView(): TasksView {
  return useSyncExternalStore(subscribe, read, () => 'board' as const);
}

/** 今の Tasks の表示を記憶する */
export function useRememberTasksView(view: TasksView | undefined) {
  useEffect(() => {
    if (!view) return;
    try {
      localStorage.setItem(KEY, view);
    } catch {
      // 保存できなくても画面の操作は妨げない
    }
    listeners.forEach((listener) => listener());
  }, [view]);
}
