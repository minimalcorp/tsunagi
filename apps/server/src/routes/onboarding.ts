import type { FastifyInstance } from 'fastify';
import {
  PROFILE_AGENTS,
  getAgentAvailability,
  opencodeAdapter,
  type ProfileAgentAdapter,
} from '../lib/agents/index.js';
import { DEFAULT_PROFILE, getProfileAuthStatus, listProfiles } from '../lib/agent-profiles.js';

/** 導入済みのエージェントで、システム既定かいずれかのプロファイルがログイン済みか */
async function isAgentLoggedIn(agent: ProfileAgentAdapter): Promise<boolean> {
  if (!(await getAgentAvailability(agent)).installed) return false;
  if ((await getProfileAuthStatus(agent, DEFAULT_PROFILE)).loggedIn) return true;
  const profiles = await listProfiles(agent);
  const statuses = await Promise.all(profiles.map((p) => getProfileAuthStatus(agent, p.slug)));
  return statuses.some((status) => status.loggedIn);
}

export async function onboardingRoutes(fastify: FastifyInstance) {
  // GET /onboarding/status
  fastify.get('/onboarding/status', async (_request, reply) => {
    try {
      const [loggedIn, opencode] = await Promise.all([
        Promise.all(
          PROFILE_AGENTS.map(async (agent) => [agent.id, await isAgentLoggedIn(agent)] as const)
        ),
        // OpenCode はログイン不要（ローカルLLMを使う）。使える CLI があれば Claude / Codex なしで始められる
        getAgentAvailability(opencodeAdapter),
      ]);
      const agentLoggedIn = Object.fromEntries(loggedIn);
      const anyLoggedIn = loggedIn.some(([, value]) => value);

      return reply.status(200).send({
        data: {
          completed: anyLoggedIn || opencode.supported,
          agentLoggedIn,
          opencodeReady: opencode.supported,
        },
      });
    } catch (error) {
      fastify.log.error(error, 'GET /onboarding/status error');
      return reply.status(500).send({ error: 'Failed to fetch onboarding status' });
    }
  });
}
