import * as fs from 'fs/promises';
import * as path from 'path';
import { readAppSetting } from './app-settings.js';
import { expandHome } from './space-path.js';

/**
 * hub: 会社（GitHub の owner）ごとに repo の clone を置く場所。`<hub>/<org>/<repo>`。
 * どの会社・repo があるかはフォルダを正とし、DB には持たない。
 */

const HUB_SETTING_KEY = 'hub';
const DEFAULT_HUB = { root: '~/hub' };

export interface HubOrg {
  name: string;
  path: string;
  repos: Array<{ name: string; path: string }>;
}

export async function getHubRoot(): Promise<string> {
  const { root } = await readAppSetting(HUB_SETTING_KEY, DEFAULT_HUB);
  return path.resolve(expandHome(root));
}

/** clone 途中のディレクトリ名の接頭辞（一覧に出さない） */
export const CLONING_PREFIX = '.tsunagi-clone-';

/** 直下のディレクトリ名（シンボリックリンク先がディレクトリのものを含む） */
async function listDirs(dir: string): Promise<string[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const isDir = await Promise.all(
    names.map(
      async (name) =>
        !name.startsWith(CLONING_PREFIX) &&
        ((await fs.stat(path.join(dir, name)).catch(() => null))?.isDirectory() ?? false)
    )
  );
  return names.filter((_, i) => isDir[i]).sort((a, b) => a.localeCompare(b));
}

/** repo の無いフォルダ（最初の clone の途中など）は会社とみなさない */
export async function listHubOrgs(): Promise<HubOrg[]> {
  const root = await getHubRoot();
  const orgs = await Promise.all(
    // GitHub の owner 名は「.」で始まらない
    (await listDirs(root))
      .filter((name) => !name.startsWith('.'))
      .map(async (name) => {
        const orgPath = path.join(root, name);
        const dirs = await listDirs(orgPath);
        const isRepo = await Promise.all(
          dirs.map((dir) =>
            fs.stat(path.join(orgPath, dir, '.git')).then(
              () => true,
              () => false
            )
          )
        );
        return {
          name,
          path: orgPath,
          repos: dirs
            .filter((_, i) => isRepo[i])
            .map((dir) => ({ name: dir, path: path.join(orgPath, dir) })),
        };
      })
  );
  return orgs.filter(({ repos }) => repos.length > 0);
}

/** symlink を解決したパス。無ければそのまま */
export function realpathOr(target: string): Promise<string> {
  return fs.realpath(target).catch(() => target);
}

/** フォルダがどの会社・repo の中か（worktree は `<repo>/.claude/worktrees/` にあるため repo の中になる） */
export async function locateInHub(
  cwd: string
): Promise<{ org: string; repo: string | null } | null> {
  const [root, dir] = await Promise.all([getHubRoot().then(realpathOr), realpathOr(cwd)]);
  const relative = path.relative(root, dir);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  const [org, repo] = relative.split(path.sep);
  return { org, repo: repo ?? null };
}
