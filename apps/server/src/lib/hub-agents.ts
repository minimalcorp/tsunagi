import * as path from 'path';
import type { Server as SocketIOServer } from 'socket.io';
import type { OrgRepo, OrgsState } from '@minimalcorp/tsunagi-shared';
import { resolveAgentProfileEnv } from './agent-profiles.js';
import { claudeAdapter } from './agents/claude.js';
import { agentCliEnv, runAgentCli } from './agents/cli.js';
import { loadTrust } from './claude-trust.js';
import { getHubRoot, listHubOrgs, realpathOr, type HubOrg } from './hub.js';
import { getEnv } from './repositories/environment.js';

/**
 * 会社ごとの、返事を待っているセッションの数。`claude agents --json` を正とし、画面の文字は読まない。
 * hook が届いたときと一定間隔で数え直し、変わったら orgs:changed で配信する
 */

const IDLE_INTERVAL_MS = 30_000;
/** 返事待ちがある間は、返事をしたことに早く気づけるよう間隔を詰める */
const WAITING_INTERVAL_MS = 5_000;
/** hook は状態が変わる直前に届くことがあるため、少し後にも数え直す */
const HOOK_DELAYS_MS = [300, 2_000];

let io: SocketIOServer | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastState: OrgsState | null = null;
let running: Promise<OrgsState> | null = null;
let rerun: Promise<OrgsState> | null = null;

/** 会社に割り当てた Claude プロファイルの設定ディレクトリ（システム既定は undefined） */
export async function getOrgConfigDir(org: string): Promise<string | undefined> {
  return resolveAgentProfileEnv(await getEnv('owner', org)).env[
    claudeAdapter.profile.configDirEnvKey
  ];
}

/** 返事待ちのセッションの cwd */
async function listWaitingDirs(hubRoot: string, configDir: string | undefined): Promise<string[]> {
  const { stdout } = await runAgentCli(
    'claude',
    ['agents', '--json', '--all', '--cwd', hubRoot],
    agentCliEnv(claudeAdapter.profile, configDir)
  );
  const rows = JSON.parse(stdout) as Array<{ cwd?: string; state?: string }>;
  return Promise.all(
    rows.flatMap(({ cwd, state }) => (state === 'blocked' && cwd ? [realpathOr(cwd)] : []))
  );
}

async function countWaiting(hubRoot: string, orgs: HubOrg[]): Promise<Map<string, number>> {
  const byProfile = new Map<string | undefined, HubOrg[]>();
  for (const org of orgs) {
    const configDir = await getOrgConfigDir(org.name);
    byProfile.set(configDir, [...(byProfile.get(configDir) ?? []), org]);
  }
  const counts = new Map<string, number>();
  await Promise.all(
    [...byProfile].map(async ([configDir, members]) => {
      const dirs = await listWaitingDirs(hubRoot, configDir).catch(() => null);
      for (const org of members) {
        const root = await realpathOr(org.path);
        const count = dirs
          ? dirs.filter((dir) => dir === root || dir.startsWith(root + path.sep)).length
          : // 数えられなかったときは、前の数を残す
            (lastState?.orgs.find((o) => o.name === org.name)?.waiting ?? 0);
        counts.set(org.name, count);
      }
    })
  );
  return counts;
}

async function withTrust(org: HubOrg): Promise<OrgRepo[]> {
  const isTrusted = await loadTrust(await getOrgConfigDir(org.name));
  return Promise.all(
    org.repos.map(async (repo) => ({ ...repo, trusted: await isTrusted(repo.path) }))
  );
}

async function load(): Promise<OrgsState> {
  const [hubRoot, orgs] = await Promise.all([getHubRoot(), listHubOrgs()]);
  const [counts, repos] = await Promise.all([
    countWaiting(hubRoot, orgs),
    Promise.all(orgs.map(withTrust)),
  ]);
  const state = {
    hubRoot,
    orgs: orgs.map((org, i) => ({
      ...org,
      repos: repos[i],
      waiting: counts.get(org.name) ?? 0,
    })),
  };
  const changed = JSON.stringify(state) !== JSON.stringify(lastState);
  lastState = state;
  if (changed) io?.emit('orgs:changed', state);
  return state;
}

/** 数え直す。実行中なら、その後にもう一度だけ行う（実行中の結果は、呼ばれる前の状態かもしれないため） */
export function refreshHub(): Promise<OrgsState> {
  if (running) {
    rerun ??= running
      .catch(() => undefined)
      .then(() => {
        rerun = null;
        return refreshHub();
      });
    return rerun;
  }
  running = load().finally(() => {
    running = null;
  });
  return running;
}

/** 直近の状態をすぐ返し、裏で数え直す（変わっていれば orgs:changed が届く） */
export async function getOrgsState(): Promise<OrgsState> {
  const refreshed = refreshHub();
  if (!lastState) return refreshed;
  void refreshed.catch(() => undefined);
  return lastState;
}

export function scheduleHubRefresh(): void {
  for (const delay of HOOK_DELAYS_MS) {
    setTimeout(() => void refreshHub().catch(() => undefined), delay).unref();
  }
}

export function startHubWatch(server: SocketIOServer): void {
  io = server;
  const tick = async () => {
    // 見ている画面が無ければ数えない
    if (server.engine.clientsCount > 0) await refreshHub().catch(() => undefined);
    const waiting = lastState?.orgs.some((org) => org.waiting > 0) ?? false;
    timer = setTimeout(() => void tick(), waiting ? WAITING_INTERVAL_MS : IDLE_INTERVAL_MS);
    timer.unref();
  };
  void tick();
}

export function stopHubWatch(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  io = null;
}
