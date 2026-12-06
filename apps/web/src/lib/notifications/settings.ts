'use client';

import { useSyncExternalStore } from 'react';
import type { AgentNotifyKind } from '@minimalcorp/tsunagi-shared';
import { getNotifier } from './notifier';
import type { NotifyPermission } from './types';

/**
 * 通知の設定。許可がブラウザ単位のため、設定もブラウザごとに localStorage へ保存する。
 * enabled: 全体の ON/OFF（許可が granted のときだけ効く）。kinds: 種類ごとの ON/OFF（エージェント共通）。
 * onboarded: オンボーディングの通知の案内に回答済み
 */
export interface NotificationSettings {
  enabled: boolean;
  kinds: Record<AgentNotifyKind, boolean>;
  onboarded: boolean;
}

const STORAGE_KEY = 'tsunagi:notifications';

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: false,
  kinds: { success: true, error: true, question: true },
  onboarded: false,
};

const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cachedSettings = DEFAULT_NOTIFICATION_SETTINGS;

function parse(raw: string | null): NotificationSettings {
  if (!raw) return DEFAULT_NOTIFICATION_SETTINGS;
  try {
    const value = JSON.parse(raw) as Partial<NotificationSettings>;
    return {
      enabled: value.enabled === true,
      kinds: { ...DEFAULT_NOTIFICATION_SETTINGS.kinds, ...value.kinds },
      onboarded: value.onboarded === true,
    };
  } catch {
    return DEFAULT_NOTIFICATION_SETTINGS;
  }
}

/** useSyncExternalStore 用に、保存値が変わらない限り同じオブジェクトを返す */
export function readNotificationSettings(): NotificationSettings {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    // localStorage が使えない環境では既定値
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSettings = parse(raw);
  }
  return cachedSettings;
}

export function updateNotificationSettings(
  update: (current: NotificationSettings) => NotificationSettings
): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(update(readNotificationSettings())));
  } catch {
    // localStorage が使えない環境では保存できない
  }
  listeners.forEach((listener) => listener());
}

function subscribeSettings(listener: () => void) {
  listeners.add(listener);
  // 他のタブでの変更（同じタブ内の変更では storage イベントは発火しない）
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useNotificationSettings(): NotificationSettings {
  return useSyncExternalStore(
    subscribeSettings,
    readNotificationSettings,
    () => DEFAULT_NOTIFICATION_SETTINGS
  );
}

/** 通知の許可状態。サーバー描画中は判定できないため null */
export function useNotificationPermission(): NotifyPermission | null {
  return useSyncExternalStore(
    (listener) => getNotifier().subscribePermission(listener),
    () => getNotifier().getPermission(),
    () => null
  );
}
