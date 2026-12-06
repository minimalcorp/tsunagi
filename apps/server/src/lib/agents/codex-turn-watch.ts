import { closeSync, fstatSync, openSync, readSync, unwatchFile, watchFile } from 'fs';

/**
 * Codex はエラー（API エラー・リトライ切れ）で終わったターンに hook（Stop 等）を送らず、
 * 会話記録（rollout-*.jsonl）に `task_complete` を `error` 付きで書くだけ。
 * そのためターンの間だけ会話記録の追記を見張り、失敗で終わったら知らせる。
 * 読み込みは同期で行う（1 回の追記は小さく、hook の処理と順番が入れ替わらないように）
 */

interface TurnWatch {
  path: string;
  turnId: string;
  /** 読み終えた位置 */
  offset: number;
  /** 改行で終わっていない行の残り */
  rest: string;
  listener: () => void;
  onFailure: () => void;
}

type TurnResult = 'failed' | 'completed' | null;

/** タブID → 見張っているターン（1 タブにつき実行中のターンは 1 つ） */
const watches = new Map<string, TurnWatch>();

/** 追記を確認する間隔。エラーの通知が遅れる最大の時間になる */
const POLL_INTERVAL_MS = 1000;

interface RolloutLine {
  type?: string;
  payload?: { type?: string; turn_id?: string; error?: unknown };
}

/** このターンの終わりの行なら結果、それ以外は null */
function turnResult(line: string, turnId: string): TurnResult {
  if (!line.includes('"task_complete"')) return null;
  let parsed: RolloutLine;
  try {
    parsed = JSON.parse(line) as RolloutLine;
  } catch {
    return null;
  }
  const { type, payload } = parsed;
  if (type !== 'event_msg' || payload?.type !== 'task_complete' || payload.turn_id !== turnId) {
    return null;
  }
  return payload.error ? 'failed' : 'completed';
}

/** 前回の続きから読み、このターンの終わりが見つかれば結果を返す */
function readAppended(watch: TurnWatch): TurnResult {
  let fd: number;
  try {
    fd = openSync(watch.path, 'r');
  } catch {
    return null; // まだ作られていない（最初のターン）
  }
  try {
    const { size } = fstatSync(fd);
    if (size <= watch.offset) return null;
    const buffer = Buffer.alloc(size - watch.offset);
    const bytesRead = readSync(fd, buffer, 0, buffer.length, watch.offset);
    watch.offset += bytesRead;
    const lines = (watch.rest + buffer.subarray(0, bytesRead).toString('utf-8')).split('\n');
    watch.rest = lines.pop() ?? '';
    for (const line of lines) {
      const result = turnResult(line, watch.turnId);
      if (result) return result;
    }
    return null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

function unwatch(tabId: string, watch: TurnWatch): void {
  unwatchFile(watch.path, watch.listener);
  if (watches.get(tabId) === watch) watches.delete(tabId);
}

/** 残りの追記を読んでから見張りをやめる。ターンが失敗で終わっていれば知らせる */
function finish(tabId: string, watch: TurnWatch): void {
  const result = readAppended(watch);
  unwatch(tabId, watch);
  if (result === 'failed') watch.onFailure();
}

/**
 * ターンが hook（Stop / Interrupt / SessionEnd）で終わったとき、残りの追記を読んでから見張りをやめる。
 * `codex exec` はエラーのターンの直後に SessionEnd を送るため、次の確認を待たずに読む
 */
export function finishTurnWatch(tabId: string): void {
  const watch = watches.get(tabId);
  if (watch) finish(tabId, watch);
}

/**
 * ターンの終わりを見張る。hook の応答より前（Codex がモデルに送る前）に呼ぶため、
 * 開始位置は同期で決める（それより前の行はこのターンの終わりではない）。
 * 前のターンを見張っていれば、先に残りを読んでから入れ替える（エラーの直後に次のプロンプトが来ても取りこぼさない）
 */
export function watchTurnFailure(
  tabId: string,
  transcriptPath: string,
  turnId: string,
  onFailure: () => void
): void {
  const previous = watches.get(tabId);
  if (previous) finish(tabId, previous);

  let offset = 0; // 会話記録がまだ無ければ、作られた時点の先頭から読む
  try {
    const fd = openSync(transcriptPath, 'r');
    try {
      offset = fstatSync(fd).size;
    } finally {
      closeSync(fd);
    }
  } catch {
    // まだ作られていない
  }
  const watch: TurnWatch = {
    path: transcriptPath,
    turnId,
    offset,
    rest: '',
    listener: () => {
      if (watches.get(tabId) !== watch) return;
      const result = readAppended(watch);
      if (result === null) return;
      unwatch(tabId, watch);
      if (result === 'failed') watch.onFailure();
    },
    onFailure,
  };
  watches.set(tabId, watch);
  // 存在しないファイルも見張れる（作られると変化として通知される）
  watchFile(transcriptPath, { interval: POLL_INTERVAL_MS, persistent: false }, watch.listener);
}
