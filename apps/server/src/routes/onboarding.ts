import type { FastifyInstance } from 'fastify';
import {
  NO_LOGIN_AGENTS,
  PROFILE_AGENTS,
  getAgentAvailability,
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
      const [loggedIn, noLogin] = await Promise.all([
        Promise.all(
          PROFILE_AGENTS.map(async (agent) => [agent.id, await isAgentLoggedIn(agent)] as const)
        ),
        // ログイン不要のエージェント（OpenCode）は、使える CLI があればそれだけで始められる
        Promise.all(NO_LOGIN_AGENTS.map(getAgentAvailability)),
      ]);
      const agentLoggedIn = Object.fromEntries(loggedIn);
      const ready =
        loggedIn.some(([, value]) => value) ||
        noLogin.some((availability) => availability.supported);

      return reply.status(200).send({ data: { completed: ready, agentLoggedIn } });
    } catch (error) {
      fastify.log.error(error, 'GET /onboarding/status error');
      return reply.status(500).send({ error: 'Failed to fetch onboarding status' });
    }
  });
}
