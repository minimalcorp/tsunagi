import * as path from 'path';
import { shellQuote, writeFileAtomic } from './agents/launch-util.js';
import { getStateDir } from './data-path.js';

/**
 * タスク進捗（プログレスバー）の元になる Task 系ツール。
 * Claude Code は旧モデル以外ではこれらを既定で無効にしており、--allowedTools で明示すると有効になる
 */
const TASK_TOOLS = 'TaskCreate,TaskGet,TaskUpdate,TaskList';

/** auto mode で起動する。bypass permissions は Shift+Tab で切り替えられるよう選択肢にだけ残す */
const PERMISSION_ARGS = '--permission-mode auto --allow-dangerously-skip-permissions';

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
claude ${PERMISSION_ARGS} --allowedTools ${TASK_TOOLS} --resume "$session_id" 2>/dev/null ||
  exec claude ${PERMISSION_ARGS} --allowedTools ${TASK_TOOLS} --session-id "$session_id"
`;
  const file = path.join(getStateDir(), 'launch-claude.sh');
  await writeFileAtomic(file, script);
  return file;
}

/** claude の起動コマンド（既存セッションがあれば resume） */
export async function buildClaudeCommand(sessionId: string): Promise<string> {
  return `sh ${shellQuote(await writeLauncher())} ${sessionId}`;
}
