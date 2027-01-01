import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as os from 'os';
import type { FastifyInstance } from 'fastify';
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

export async function commandsRoutes(fastify: FastifyInstance) {
  // POST /commands/open
  fastify.post<{ Body: { commandType: string; spaceId: string } }>(
    '/commands/open',
    async (request, reply) => {
      try {
        const { commandType, spaceId } = request.body;

        const space = spaceId ? await getSpace(spaceId) : null;
        if (!space || space.deletedAt) {
          return reply.status(404).send({ error: 'Space not found' });
        }

        if (commandType === 'vscode') {
          await execFileAsync('code', [space.path]);
        } else if (commandType === 'terminal') {
          await openTerminal(space.path);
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
    }
  );
}
