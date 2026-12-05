import { randomUUID } from 'crypto';
import { mkdir, rename, writeFile } from 'fs/promises';
import * as path from 'path';
import { getStateDir } from './data-path.js';

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * タスク進捗（プログレスバー）の元になる Task 系ツール。
 * Claude Code は旧モデル以外ではこれらを既定で無効にしており、--allowedTools で明示すると有効になる
 */
const TASK_TOOLS = 'TaskCreate,TaskGet,TaskUpdate,TaskList';

/**
 * claude の起動スクリプトを書き出し、そのパスを返す。`sh <script> <session-id>` で起動し、
 * 既存セッションがあれば resume、なければ新規作成する。
 * 起動コマンドは PTY に1行で書き込むため、macOS の端末入力の1行上限（MAX_CANON = 1024 バイト）を
 * 超えると後ろが切り捨てられる。引数はスクリプトに閉じ込め、コマンドを短く保つ。
 */
async function writeLauncher(): Promise<string> {
  const script = `#!/bin/sh
# usage: launch-claude.sh <session-id>
session_id=$1
claude --dangerously-skip-permissions --allowedTools ${TASK_TOOLS} --resume "$session_id" 2>/dev/null ||
  exec claude --dangerously-skip-permissions --allowedTools ${TASK_TOOLS} --session-id "$session_id"
`;
  const file = path.join(getStateDir(), 'launch-claude.sh');
  await mkdir(path.dirname(file), { recursive: true });
  // 複数タブの同時起動で書きかけのファイルを読まないよう、書き終えてから置き換える
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, script);
  await rename(tmp, file);
  return file;
}

/** claude の起動コマンド（既存セッションがあれば resume） */
export async function buildClaudeCommand(sessionId: string): Promise<string> {
  return `sh ${shellQuote(await writeLauncher())} ${sessionId}`;
}
