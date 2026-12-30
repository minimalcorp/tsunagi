import * as os from 'os';
import type { FastifyInstance } from 'fastify';
import type { SetupStatus } from '@minimalcorp/tsunagi-shared';
import {
  DEFAULT_PROFILE,
  LOGIN_SESSION_PREFIX,
  getProfileAuthStatus,
} from '../lib/agent-profiles.js';
import { claudeAdapter } from '../lib/agents/claude.js';
import {
  forgetAgentAvailability,
  getAgentAvailability,
  isAtLeast,
  runAgentCli,
} from '../lib/agents/cli.js';
import { GITHUB_TOKEN_KEYS, getGithubLogin, isGhInstalled } from '../lib/github-cli.js';
import { ptyManager } from '../pty-manager.js';

/** Orgs で使う `claude agents` の --cwd / --plugin-dir / --json を確認したバージョン */
const MIN_ORGS_CLAUDE_VERSION = [2, 1, 358] as const;

/**
 * 準備の操作。どれも公式の手順をそのまま端末で実行する。
 * gh のコード表示のクリップボード連携は、サーバーと同じマシンの画面で使う macOS だけで付ける
 */
const ACTIONS: Record<string, string> = {
  'claude-install': 'curl -fsSL https://claude.ai/install.sh | bash',
  'claude-update': 'claude update',
  'claude-login': claudeAdapter.profile.loginCommand,
  'gh-install': 'brew install gh',
  'gh-login': `gh auth login --hostname github.com --git-protocol https --web${
    os.platform() === 'darwin' ? ' --clipboard' : ''
  } && gh auth setup-git`,
};

function hasHomebrew(): Promise<boolean> {
  return runAgentCli('brew', ['--version'], process.env).then(
    () => true,
    () => false
  );
}

export async function setupRoutes(fastify: FastifyInstance) {
  // GET /setup/status - 準備の状態（保存せず、毎回調べる）
  fastify.get('/setup/status', async (_request, reply) => {
    forgetAgentAvailability(claudeAdapter);
    const [claude, auth, ghInstalled, installable] = await Promise.all([
      getAgentAvailability(claudeAdapter),
      getProfileAuthStatus(claudeAdapter, DEFAULT_PROFILE),
      isGhInstalled(),
      hasHomebrew(),
    ]);
    const version = claude.version?.split('.').map(Number);
    const data: SetupStatus = {
      claude: {
        installed: claude.installed,
        supported: version !== undefined && isAtLeast(version, MIN_ORGS_CLAUDE_VERSION),
        version: claude.version,
        minVersion: MIN_ORGS_CLAUDE_VERSION.join('.'),
        loggedIn: auth.loggedIn,
        account: auth.email,
      },
      github: {
        installed: ghInstalled,
        installable,
        ...(ghInstalled ? await getGithubLogin() : { loggedIn: false }),
      },
    };
    return reply.send({ data });
  });

  // POST /setup/terminal/:action - 準備の操作を行う端末を開く（閉じるのは DELETE /agent-profiles/login/:sessionId）
  fastify.post<{ Params: { action: string } }>(
    '/setup/terminal/:action',
    async (request, reply) => {
      const { action } = request.params;
      const command = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
      if (!command) return reply.status(404).send({ error: 'Unknown action' });
      const sessionId = `${LOGIN_SESSION_PREFIX}setup-${action}-${crypto.randomUUID()}`;
      // トークンの環境変数があると、gh はログインを受け付けない
      const session = ptyManager.createSession(sessionId, os.homedir(), {}, GITHUB_TOKEN_KEYS, {
        tsunagiPlugin: false,
      });
      // 成功したら端末を終え、画面はそれを合図に次へ進む。失敗したときは理由が読めるようシェルを残す。
      // シェルの初期化（プロンプト表示）を待つため少し遅延させて書き込む
      setTimeout(() => {
        if (ptyManager.getSession(sessionId) === session) session.pty.write(`${command} && exit\n`);
      }, 300);
      return reply.status(201).send({ data: { sessionId } });
    }
  );
}
