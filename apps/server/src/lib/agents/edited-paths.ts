import path from 'node:path';
import { fileKindOf } from '../local-file.js';

/** Claude Code のファイル編集ツールと、対象パスを持つ入力キー */
const CLAUDE_EDIT_TOOLS: Record<string, string> = {
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};

/** File Viewer で開けるファイルだけを絶対パスにして返す */
function toViewablePaths(paths: string[], cwd: string | undefined): string[] {
  const result = new Set<string>();
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const abs = path.isAbsolute(trimmed) ? trimmed : cwd ? path.resolve(cwd, trimmed) : null;
    if (abs && fileKindOf(abs)) result.add(path.normalize(abs));
  }
  return [...result];
}

/** Claude の PostToolUse から編集したファイルを取り出す */
export function claudeEditedPaths(
  toolName: string | undefined,
  input: Record<string, unknown> | undefined,
  cwd: string | undefined
): string[] {
  const key = toolName ? CLAUDE_EDIT_TOOLS[toolName] : undefined;
  const value = key ? input?.[key] : undefined;
  return typeof value === 'string' ? toViewablePaths([value], cwd) : [];
}

const PATCH_FILE_LINE = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm;

/** tool_input 内の文字列を再帰的に集める（apply_patch の入力形式に依存しないため） */
function collectStrings(value: unknown, out: string[], depth = 0) {
  if (depth > 4) return;
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out, depth + 1));
  else if (value && typeof value === 'object') {
    Object.values(value).forEach((v) => collectStrings(v, out, depth + 1));
  }
}

/** Codex の apply_patch（`*** Add File: <path>` 等）から編集したファイルを取り出す */
export function codexEditedPaths(
  toolName: string | undefined,
  input: unknown,
  cwd: string | undefined
): string[] {
  if (toolName !== 'apply_patch') return [];
  const texts: string[] = [];
  collectStrings(input, texts);
  const paths = texts.flatMap((text) => [...text.matchAll(PATCH_FILE_LINE)].map((m) => m[1]));
  return toViewablePaths(paths, cwd);
}

/** OpenCode のファイル編集ツール（入力の path にファイルの絶対パスが入る） */
export const OPENCODE_EDIT_TOOLS: ReadonlySet<string> = new Set(['write', 'edit', 'multiedit']);

/** OpenCode の tool.execute.after から編集したファイルを取り出す */
export function opencodeEditedPaths(
  toolName: string | undefined,
  input: Record<string, unknown> | undefined,
  cwd: string | undefined
): string[] {
  if (!toolName || !OPENCODE_EDIT_TOOLS.has(toolName)) return [];
  const value = input?.path ?? input?.filePath;
  return typeof value === 'string' ? toViewablePaths([value], cwd) : [];
}
