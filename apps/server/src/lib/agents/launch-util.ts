import { randomUUID } from 'crypto';
import { mkdir, rename, writeFile } from 'fs/promises';
import * as path from 'path';
import type { HookRequest } from './types.js';

/**
 * PTY 内のプロセス（エージェントの hook・MCP・エディタ）から tsunagi の API を叩くベース URL。
 * Fastify(API) の公開ポートで、index.ts と同じ既定値・同じ環境変数を見る
 */
export const SERVER_URL = `http://localhost:${Number(process.env.TSUNAGI_SERVER_PORT) || 2791}`;

/**
 * hook の送信元タブを示すヘッダー。エージェントのセッションIDがタブIDと別の場合に、
 * hook のコマンド・プラグインが PTY の env（TSUNAGI_SESSION_ID）から付ける
 */
const TAB_ID_HEADER = 'x-tsunagi-tab-id';

export function tabIdFromHeaders(headers: HookRequest['headers']): string | undefined {
  const header = headers[TAB_ID_HEADER];
  return Array.isArray(header) ? header[0] : header;
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** 複数タブの同時起動で書きかけのファイルを読まないよう、書き終えてから置き換える */
export async function writeFileAtomic(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, file);
}

/**
 * Claude Code 用のプラグイン（TSUNAGI_PLUGIN_DIR = <marketplace>/plugins/tsunagi-plugin）からの
 * 相対パスを絶対パスにする。プラグインが無い開発環境などでは undefined
 */
export function pluginFilePath(...segments: string[]): string | undefined {
  const pluginDir = process.env.TSUNAGI_PLUGIN_DIR;
  return pluginDir ? path.resolve(pluginDir, ...segments) : undefined;
}
