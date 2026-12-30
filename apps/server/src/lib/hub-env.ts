import * as fs from 'fs/promises';
import * as path from 'path';
import { RESERVED_ENV_KEYS } from './agent-profiles.js';
import { shellQuote } from './agents/launch-util.js';
import { getTsunagiDataDir } from './data-path.js';
import { prisma } from './db.js';
import { getHubRoot } from './hub.js';

/**
 * hub のセッションに渡す環境変数を、シェルが読み込むファイルに書き出す。
 *
 * `claude agents` のセッションは共有の常駐サービスから起動され、PTY に付けた環境変数は会社・repo ごとに
 * 分けられない。代わりに、プラグインの SessionStart hook（tsunagi-hub-plugin の scripts/load-hub-env.sh）がこのファイルを
 * Bash コマンドの直前に読み込ませ、今いるフォルダから会社と repo を決める。
 */

interface EnvRow {
  key: string;
  value: string;
  scope: string;
  owner: string | null;
  repo: string | null;
}

const SHELL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 消すとコマンドが動かなくなるため、値の無い会社・repo でも元の値を残す変数 */
const KEEP_KEYS = new Set([
  'HOME',
  'LANG',
  'LOGNAME',
  'PATH',
  'PWD',
  'SHELL',
  'TERM',
  'TMPDIR',
  'USER',
]);

export function getHubEnvPath(): string {
  return path.join(getTsunagiDataDir(), 'hub-env.sh');
}

function exportLines(rows: EnvRow[], indent: string): string[] {
  return rows.map(({ key, value }) => `${indent}export ${key}=${shellQuote(value)}`);
}

/** `case <subject> in <名前>) export ... ;; esac` */
function caseLines(subject: string, groups: Map<string, EnvRow[]>): string[] {
  if (groups.size === 0) return [];
  return [
    `  case "${subject}" in`,
    ...[...groups].flatMap(([name, rows]) => [
      `    ${shellQuote(name)})`,
      ...exportLines(rows, '      '),
      '      ;;',
    ]),
    '  esac',
  ];
}

function groupBy(rows: EnvRow[], keyOf: (row: EnvRow) => string): Map<string, EnvRow[]> {
  const groups = new Map<string, EnvRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

/** 後に読むものが優先: global → owner → repo（repositories/environment.ts の getEnv と同じ順） */
export function renderHubEnv(hubRoot: string, rows: EnvRow[]): string {
  const vars = rows.filter(
    ({ key }) => SHELL_NAME_RE.test(key) && !RESERVED_ENV_KEYS.includes(key)
  );
  // 常駐サービスを最初に起動した端末の値（別の repo のものかもしれない）を残さない
  const unsetKeys = [...new Set(vars.map(({ key }) => key))].filter((key) => !KEEP_KEYS.has(key));
  const root = shellQuote(hubRoot);

  return [
    '# tsunagi が書き出すファイル。変更は tsunagi の Settings で行う（手で直しても上書きされる）',
    '_tsunagi_dir=$(pwd -P)',
    'case "$_tsunagi_dir" in',
    `  ${root}/*)`,
    `  _tsunagi_rest=\${_tsunagi_dir#${root}/}`,
    '  _tsunagi_org=${_tsunagi_rest%%/*}',
    '  _tsunagi_repo=${_tsunagi_rest#"$_tsunagi_org"}',
    '  _tsunagi_repo=${_tsunagi_repo#/}',
    '  _tsunagi_repo=${_tsunagi_repo%%/*}',
    ...(unsetKeys.length > 0 ? [`  unset ${unsetKeys.join(' ')}`] : []),
    ...exportLines(
      vars.filter(({ scope }) => scope === 'global'),
      '  '
    ),
    ...caseLines(
      '$_tsunagi_org',
      groupBy(
        vars.filter(({ scope }) => scope === 'owner'),
        ({ owner }) => `${owner}`
      )
    ),
    ...caseLines(
      '$_tsunagi_org/$_tsunagi_repo',
      groupBy(
        vars.filter(({ scope }) => scope === 'repo'),
        ({ owner, repo }) => `${owner}/${repo}`
      )
    ),
    '  unset _tsunagi_rest _tsunagi_org _tsunagi_repo',
    '  ;;',
    'esac',
    'unset _tsunagi_dir',
    '',
  ].join('\n');
}

/** hub がまだ無くても、作られた後のパス（シンボリックリンク解決後）を返す */
async function resolveHubRoot(): Promise<string> {
  const root = await getHubRoot();
  return fs.realpath(root).catch(async () => {
    const parent = await fs.realpath(path.dirname(root)).catch(() => path.dirname(root));
    return path.join(parent, path.basename(root));
  });
}

async function write(): Promise<void> {
  const [root, rows] = await Promise.all([
    resolveHubRoot(),
    prisma.environmentVariable.findMany({
      where: { enabled: true },
      orderBy: { createdAt: 'asc' },
      select: { key: true, value: true, scope: true, owner: true, repo: true },
    }),
  ]);
  const file = getHubEnvPath();
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  // 値に鍵が含まれるため、本人だけが読めるようにする（残っていた tmp の権限を引き継がないよう先に消す）
  await fs.rm(tmp, { force: true });
  await fs.writeFile(tmp, renderHubEnv(root, rows), { mode: 0o600 });
  await fs.rename(tmp, file);
}

let queue: Promise<void> = Promise.resolve();

/** 起動時と、環境変数を変更した後に呼ぶ。続けて呼ばれても、最後に書かれる内容が最新になるよう直列にする */
export function writeHubEnv(): Promise<void> {
  const next = queue.then(write);
  queue = next.catch(() => {});
  return next;
}
