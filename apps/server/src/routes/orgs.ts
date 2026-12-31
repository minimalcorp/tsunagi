import type { FastifyInstance } from 'fastify';
import type { RepoCandidate, RepoCandidates } from '@minimalcorp/tsunagi-shared';
import { githubTokenOf, listGithubRepos, type GithubRepo } from '../lib/github-cli.js';
import { parseGitUrl } from '../lib/git-url.js';
import { ClaudeTrustError, trustRepos } from '../lib/claude-trust.js';
import { getOrgConfigDir, getOrgsState, refreshHub } from '../lib/hub-agents.js';
import { HubCloneError, cloneToHub } from '../lib/hub-clone.js';
import { listHubOrgs } from '../lib/hub.js';
import { getEnv } from '../lib/repositories/environment.js';
import { getRepos } from '../lib/repositories/repository.js';

/** gh のログインと、会社に設定したトークンのそれぞれで見える repo を集める */
async function collectGithubRepos(
  owners: string[]
): Promise<{ repos: GithubRepo[]; error: string | null }> {
  const envs = await Promise.all([getEnv('global'), ...owners.map((o) => getEnv('owner', o))]);
  const tokens = new Set([undefined, ...envs.map(githubTokenOf)]);
  const results = await Promise.allSettled([...tokens].map((token) => listGithubRepos(token)));
  const failure = results.find((r) => r.status === 'rejected');
  const reason = failure?.reason as
    | { code?: string; stderr?: string; message?: string }
    | undefined;
  return {
    repos: results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
    error: reason
      ? reason.code === 'ENOENT'
        ? 'GitHub CLI (gh) がありません'
        : reason.stderr?.trim() || reason.message || 'Failed to list repositories'
      : null,
  };
}

export async function orgsRoutes(fastify: FastifyInstance) {
  // GET /orgs - 会社の一覧と、返事を待っているセッションの数
  fastify.get('/orgs', async (_request, reply) => {
    return reply.send({ data: await getOrgsState() });
  });

  // GET /orgs/candidates - 「会社を追加」で選べる repo（GitHub で見えるもの + tsunagi に登録済みのもの）
  fastify.get('/orgs/candidates', async (_request, reply) => {
    const [registered, hubOrgs] = await Promise.all([getRepos(), listHubOrgs()]);
    const github = await collectGithubRepos([...new Set(registered.map((r) => r.owner))]);

    const keyOf = (owner: string, repo: string) => `${owner}/${repo}`.toLowerCase();
    const cloned = new Set(hubOrgs.flatMap((o) => o.repos.map((r) => keyOf(o.name, r.name))));
    const byKey = new Map<string, RepoCandidate>();
    for (const { owner, repo } of registered) {
      const key = keyOf(owner, repo);
      byKey.set(key, { owner, repo, private: false, registered: true, cloned: cloned.has(key) });
    }
    for (const { owner, repo, private: isPrivate } of github.repos) {
      const key = keyOf(owner, repo);
      const known = byKey.get(key);
      if (known) known.private = isPrivate;
      else {
        byKey.set(key, {
          owner,
          repo,
          private: isPrivate,
          registered: false,
          cloned: cloned.has(key),
        });
      }
    }
    const data: RepoCandidates = { candidates: [...byKey.values()], githubError: github.error };
    return reply.send({ data });
  });

  // POST /orgs/repos - repo を 1 つ hub に clone する（まとめて追加するときも 1 つずつ呼び、失敗を分ける）
  // trust: Claude Code で信頼済みにする。失敗しても clone は成功とし、会社の画面からやり直せるようにする
  fastify.post<{ Body: { owner?: string; repo?: string; url?: string; trust?: boolean } }>(
    '/orgs/repos',
    async (request, reply) => {
      const { url } = request.body ?? {};
      const target = url
        ? parseGitUrl(url)
        : { owner: request.body?.owner ?? '', repo: request.body?.repo ?? '', url: undefined };
      if (!target) {
        return reply.status(400).send({
          error:
            'https://github.com/owner/repo または git@github.com:owner/repo を入力してください',
        });
      }
      try {
        const result = await cloneToHub(target);
        if (request.body?.trust === true) {
          await trustRepos(await getOrgConfigDir(result.owner), [result.path]).catch(
            (error: unknown) => fastify.log.warn(error, 'Failed to trust the cloned repository')
          );
        }
        await refreshHub().catch(() => undefined);
        return reply.status(201).send({ data: result });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        fastify.log.warn({ owner: target.owner, repo: target.repo, message }, 'Hub clone failed');
        return reply
          .status(error instanceof HubCloneError ? error.statusCode : 500)
          .send({ error: message });
      }
    }
  );

  // POST /orgs/:org/trust - 会社の repo を Claude Code で信頼済みにする
  fastify.post<{ Params: { org: string }; Body: { repos?: string[] } }>(
    '/orgs/:org/trust',
    async (request, reply) => {
      const names = request.body?.repos;
      if (!Array.isArray(names) || names.length === 0) {
        return reply.status(400).send({ error: 'repos is required' });
      }
      const org = (await listHubOrgs()).find(({ name }) => name === request.params.org);
      const repos = org?.repos.filter(({ name }) => names.includes(name)) ?? [];
      if (!org || repos.length !== new Set(names).size) {
        return reply.status(404).send({ error: 'Repository not found' });
      }
      try {
        await trustRepos(
          await getOrgConfigDir(org.name),
          repos.map((repo) => repo.path)
        );
        return reply.send({ data: await refreshHub() });
      } catch (error) {
        if (!(error instanceof ClaudeTrustError)) fastify.log.error(error, 'Failed to trust repos');
        return reply
          .status(error instanceof ClaudeTrustError ? 409 : 500)
          .send({ error: error instanceof Error ? error.message : String(error) });
      }
    }
  );
}
