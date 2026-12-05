import { prisma } from './db.js';

/** AppSetting から JSON 設定を読む。未保存・破損時は既定値 */
export async function readAppSetting<T extends object>(key: string, defaults: T): Promise<T> {
  const row = await prisma.appSetting.findUnique({ where: { key } });
  if (!row) return defaults;
  try {
    return { ...defaults, ...(JSON.parse(row.value) as Partial<T>) };
  } catch {
    return defaults;
  }
}

export async function writeAppSetting<T>(key: string, settings: T): Promise<T> {
  const value = JSON.stringify(settings);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  return settings;
}
