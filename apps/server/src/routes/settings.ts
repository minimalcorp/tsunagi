import type { FastifyInstance } from 'fastify';
import {
  getClaudeTuiSettings,
  parseClaudeTuiSettings,
  saveClaudeTuiSettings,
} from '../lib/claude-tui.js';
import { notifyEnvChanged } from '../lib/pty-env-sync.js';
import { getSpaceSettings, parseSpaceSettings, saveSpaceSettings } from '../lib/space-settings.js';

export async function settingsRoutes(fastify: FastifyInstance) {
  // ---- Claude Code の TUI レンダラ ----

  fastify.get('/settings/claude-tui', async (_request, reply) => {
    return reply.status(200).send({ data: await getClaudeTuiSettings() });
  });

  fastify.put('/settings/claude-tui', async (request, reply) => {
    const parsed = parseClaudeTuiSettings(request.body);
    if ('error' in parsed) {
      return reply.status(400).send({ error: parsed.error });
    }
    const saved = await saveClaudeTuiSettings(parsed.settings);
    // 起動中の claude タブにも反映する（作り直して --resume。応答中などは反映待ちにする）
    notifyEnvChanged().catch((err: unknown) => fastify.log.warn(err, 'Failed to sync PTY env'));
    return reply.status(200).send({ data: saved });
  });

  // ---- Space ----

  fastify.get('/settings/spaces', async (_request, reply) => {
    return reply.status(200).send({ data: await getSpaceSettings() });
  });

  fastify.put('/settings/spaces', async (request, reply) => {
    const parsed = parseSpaceSettings(request.body);
    if ('error' in parsed) {
      return reply.status(400).send({ error: parsed.error });
    }
    return reply.status(200).send({ data: await saveSpaceSettings(parsed.settings) });
  });
}
