import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import * as os from 'os';
import type { FastifyInstance } from 'fastify';
import { normalizeBranchName } from '../lib/branch-utils.js';
import { getSpace } from '../lib/repositories/space.js';

const execFileAsync = promisify(execFile);

/**
 * 外部アプリで開く。パスはシェルを通さず引数として渡す
 * （Space のパスはユーザーが入力した任意のディレクトリで、引用符・$・バッククォートを含みうるため）
 */
async function openTerminal(dir: string): Promise<void> {
  const platform = os.platform();
  if (platform === 'darwin') {
    await execFileAsync('open', ['-a', 'Terminal', dir]);
    return;
  }
  if (platform === 'linux') {
    try {
      await execFileAsync('gnome-terminal', [`--working-directory=${dir}`]);
    } catch {
      // xterm は閉じるまで終わらないため待たない。作業ディレクトリは cwd で渡す
      const child = spawn('xterm', [], { cwd: dir, detached: true, stdio: 'ignore' });
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
    }
    return;
  }
  throw new Error('Unsupported platform');
}

/** Task は owner / repo / branch から worktree パスを組み立てる。Space は spaceId からディレクトリを引く */
type OpenBody = { commandType: string } & (
  | { owner: string; repo: string; branch: string; spaceId?: undefined }
  | { spaceId: string }
);

export async function commandsRoutes(fastify: FastifyInstance) {
  // POST /commands/open
  fastify.post<{ Body: OpenBody }>('/commands/open', async (request, reply) => {
    try {
      const { commandType } = request.body;

      let worktreePath: string;
      if ('spaceId' in request.body && request.body.spaceId) {
        const space = await getSpace(request.body.spaceId);
        if (!space || space.deletedAt) {
          return reply.status(404).send({ error: 'Space not found' });
        }
        worktreePath = space.path;
      } else {
        const { owner, repo, branch } = request.body as {
          owner: string;
          repo: string;
          branch: string;
        };
        worktreePath = path.join(
          os.homedir(),
          '.tsunagi',
          'workspaces',
          owner,
          repo,
          normalizeBranchName(branch)
        );
      }

      if (commandType === 'vscode') {
        await execFileAsync('code', [worktreePath]);
      } else if (commandType === 'terminal') {
        await openTerminal(worktreePath);
      } else {
        throw new Error('Invalid command type');
      }

      return reply.status(200).send({ success: true });
    } catch (error) {
      fastify.log.error(error, 'Command execution error');
      return reply.status(500).send({
        error: error instanceof Error ? error.message : 'Command failed',
      });
    }
  });
}
