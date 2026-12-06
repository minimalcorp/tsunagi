import type { SpaceSettings } from '@minimalcorp/tsunagi-shared';
import { readAppSetting, writeAppSetting } from './app-settings.js';

/** Space の設定（全端末で共有するためサーバーの AppSetting に保存する） */
const SETTING_KEY = 'spaces';

/** confirmDelete: スワイプ・メニューで削除する時に確認ダイアログを出すか */
const DEFAULT_SETTINGS: SpaceSettings = { confirmDelete: true };

export function getSpaceSettings(): Promise<SpaceSettings> {
  return readAppSetting(SETTING_KEY, DEFAULT_SETTINGS);
}

export function saveSpaceSettings(settings: SpaceSettings): Promise<SpaceSettings> {
  return writeAppSetting(SETTING_KEY, settings);
}

export function parseSpaceSettings(
  value: unknown
): { settings: SpaceSettings } | { error: string } {
  const confirmDelete = (value as { confirmDelete?: unknown } | null)?.confirmDelete;
  if (typeof confirmDelete !== 'boolean') return { error: 'confirmDelete must be a boolean' };
  return { settings: { confirmDelete } };
}
