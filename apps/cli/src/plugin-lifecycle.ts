import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTsunagiDataDir } from './versions.js';

/**
 * Claude Code plugin lifecycle management.
 *
 * Strategy: load the plugin per session via `CLAUDE_CODE_PLUGIN_DIRS`.
 *
 * - The server sets `CLAUDE_CODE_PLUGIN_DIRS` on every PTY it spawns
 *   (apps/server/src/pty-manager.ts), so only Claude sessions started inside
 *   tsunagi load the plugin. Nothing is written to the user's Claude Code
 *   settings, so there is nothing to clean up on shutdown.
 * - Older tsunagi versions installed the plugin into user scope via a local
 *   marketplace. That registration is removed once on startup.
 */

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
// dev (tsx): apps/cli/src/plugin-lifecycle.ts → THIS_DIR = apps/cli/src
//   → ../tsunagi-marketplace = apps/cli/tsunagi-marketplace ✓
// prod (compiled): <pkg>/dist/plugin-lifecycle.js → THIS_DIR = <pkg>/dist
//   → ../tsunagi-marketplace = <pkg>/tsunagi-marketplace ✓

const MARKETPLACE_NAME = 'tsunagi-marketplace';
const PLUGIN_NAME = 'tsunagi-plugin';
const PLUGIN_REF = `${PLUGIN_NAME}@${MARKETPLACE_NAME}`;

// CLAUDE_CODE_PLUGIN_DIRS に対応した最初のバージョン
const MIN_CLAUDE_VERSION = [2, 1, 280] as const;

function getLegacyCleanupMarkerPath(): string {
  return path.join(getTsunagiDataDir(), 'state', 'legacy-plugin-removed');
}

function debugLog(msg: string): void {
  if (process.env.TSUNAGI_DEBUG) {
    console.log(`[tsunagi:plugin] ${msg}`);
  }
}

function getBundledMarketplaceDir(): string {
  return path.resolve(THIS_DIR, '..', MARKETPLACE_NAME);
}

/** パッケージに同梱されたプラグインのディレクトリ（絶対パス） */
export function getPluginDir(): string {
  return path.join(getBundledMarketplaceDir(), 'plugins', PLUGIN_NAME);
}

function listFiles(root: string): string[] {
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)));
}

/**
 * 同梱のプラグイン一式を、版によらない場所（<データディレクトリ>/marketplace）に置き、
 * tsunagi-plugin のパスを返す（PTY の CLAUDE_CODE_PLUGIN_DIRS に渡す）。
 *
 * Claude の background session は tsunagi を更新した後も動き続けるが、古い版のディレクトリ
 * （versions/<版>）は更新後に消えるため、同梱のパスを渡すとプラグインのスクリプトを見失う。
 * 動いているセッションが読んでいる最中でも壊れないよう、ディレクトリごとではなくファイル単位で置き換える。
 */
export function stagePlugin(): string {
  const source = getBundledMarketplaceDir();
  const dest = path.join(getTsunagiDataDir(), 'marketplace');
  try {
    const files = listFiles(source);
    for (const file of files) {
      const target = path.join(dest, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`;
      fs.copyFileSync(path.join(source, file), tmp);
      fs.renameSync(tmp, target);
    }
    const current = new Set(files);
    for (const file of listFiles(dest)) {
      if (!current.has(file)) fs.rmSync(path.join(dest, file), { force: true });
    }
    return path.join(dest, 'plugins', PLUGIN_NAME);
  } catch (e) {
    console.warn('[tsunagi:plugin] Failed to stage the plugin, using the bundled one:', e);
    return getPluginDir();
  }
}

// tsunagi が使う `-c` キー（hooks / hooks.state / tools.update_plan 等）を確認したバージョン
const MIN_CODEX_VERSION = [0, 162, 0] as const;

// tsunagi が渡す設定の形式（providers / plugins / mcp.servers）とプラグインのイベントを確認したバージョン
const MIN_OPENCODE_VERSION = [2, 4, 5] as const;

/** `<cli> --version` の出力（例: "2.1.292 (Claude Code)" / "codex-cli 0.162.1" / "opencode v2.4.5"）から x.y.z を取り出す */
function getCliVersion(cli: string): number[] | null {
  try {
    const output = execSync(`${cli} --version`, { stdio: 'pipe' }).toString();
    const match = /(\d+)\.(\d+)\.(\d+)/.exec(output);
    return match ? match.slice(1).map(Number) : null;
  } catch {
    return null;
  }
}

function isAtLeast(version: number[], min: readonly number[]): boolean {
  for (let i = 0; i < min.length; i++) {
    if (version[i] !== min[i]) return version[i] > min[i];
  }
  return true;
}

type CliCheck =
  | { status: 'ok'; version: string }
  | { status: 'missing' }
  | { status: 'outdated'; version: string };

function checkCli(cli: string, min: readonly number[]): CliCheck {
  const version = getCliVersion(cli);
  if (!version) return { status: 'missing' };
  return isAtLeast(version, min)
    ? { status: 'ok', version: version.join('.') }
    : { status: 'outdated', version: version.join('.') };
}

/**
 * 使えるエージェント CLI（claude / codex / opencode）を確認する。どれも使えなくても起動は続け、導入は画面（/setup）で行う。
 * 戻り値は claude が使えるか（旧プラグインの掃除は claude があるときだけ行う）。
 */
export function checkAgentClis(): { claude: boolean } {
  const claude = checkCli('claude', MIN_CLAUDE_VERSION);
  const agents = [
    {
      label: 'Claude Code',
      min: MIN_CLAUDE_VERSION,
      check: claude,
      update: 'Run `claude update`.',
    },
    {
      label: 'Codex',
      min: MIN_CODEX_VERSION,
      check: checkCli('codex', MIN_CODEX_VERSION),
      update: 'Update the `codex` CLI.',
    },
    {
      label: 'OpenCode',
      min: MIN_OPENCODE_VERSION,
      check: checkCli('opencode', MIN_OPENCODE_VERSION),
      update: 'Run `opencode upgrade`.',
    },
  ];

  for (const { label, check } of agents) {
    if (check.status === 'ok') debugLog(`${label} ${check.version}`);
  }

  const outdated = (label: string, version: string, min: readonly number[]) =>
    `[tsunagi:plugin] ${label} ${version} is too old (requires ${min.join('.')}+).`;

  if (agents.every(({ check }) => check.status !== 'ok')) {
    console.error('[tsunagi:plugin] No supported coding agent CLI found.');
    for (const { label, min, check, update } of agents) {
      if (check.status === 'outdated') {
        console.error(`${outdated(label, check.version, min)} ${update}`);
      }
    }
    console.error('[tsunagi:plugin] Open tsunagi in your browser to install Claude Code.');
    return { claude: false };
  }

  // 一部だけ古い場合は起動を続け、そのエージェントのタブだけ使えない旨を出す
  for (const { label, min, check, update } of agents) {
    if (check.status === 'outdated') {
      console.warn(
        `${outdated(label, check.version, min)} ${label} tabs will not work until you update it. ${update}`
      );
    }
  }
  return { claude: claude.status === 'ok' };
}

/**
 * Run a `claude` CLI command. Returns true on success, false on failure.
 * Logs stderr on failure to aid debugging.
 */
function runClaude(args: string): boolean {
  try {
    execSync(`claude ${args}`, { stdio: 'pipe' });
    return true;
  } catch (e) {
    const err = e as { stderr?: Buffer; stdout?: Buffer };
    const detail = err.stderr?.toString().trim() || err.stdout?.toString().trim() || '';
    if (detail) console.error(`[tsunagi:plugin] claude ${args}: ${detail}`);
    return false;
  }
}

function claudeOutput(args: string): string {
  try {
    return execSync(`claude ${args}`, { stdio: 'pipe' }).toString();
  } catch {
    return '';
  }
}

/**
 * Remove the user-scope plugin / marketplace registered by older tsunagi
 * versions. Runs once; a marker file in the state dir records completion.
 * Never throws and never blocks startup on failure.
 */
export function removeLegacyPluginInstall(): void {
  const markerPath = getLegacyCleanupMarkerPath();
  if (fs.existsSync(markerPath)) return;

  // 存在確認してから消す（未登録時のエラー出力を避ける）
  let removed = true;
  if (claudeOutput('plugin list').includes(PLUGIN_REF)) {
    removed = runClaude(`plugin uninstall ${PLUGIN_REF}`) && removed;
  }
  if (claudeOutput('plugin marketplace list').includes(MARKETPLACE_NAME)) {
    removed = runClaude(`plugin marketplace remove ${MARKETPLACE_NAME}`) && removed;
  }
  if (!removed) return; // 次回起動時に再試行する

  try {
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, new Date().toISOString(), 'utf-8');
    debugLog('Legacy plugin registration removed');
  } catch {
    // マーカーを書けなくても次回再確認するだけ
  }
}
