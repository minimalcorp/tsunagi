import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import type { FastifyInstance } from 'fastify';
import * as repoRepo from '../lib/repositories/repository.js';

const WORKSPACES_ROOT = path.join(os.homedir(), '.tsunagi', 'workspaces');

export async function reposRoutes(fastify: FastifyInstance) {
  // GET /repos
  fastify.get('/repos', async (_request, reply) => {
    try {
      const repos = await repoRepo.getRepos();
      return reply.status(200).send({ data: repos });
    } catch (error) {
      fastify.log.error(error, 'GET /repos error');
      return reply.status(500).send({ error: 'Failed to fetch repositories' });
    }
  });

  // POST /repos
  fastify.post<{ Body: { owner: string; repo: string; cloneUrl: string } }>(
    '/repos',
    async (request, reply) => {
      try {
        const { owner, repo, cloneUrl } = request.body;

        if (!owner || !repo || !cloneUrl) {
          return reply
            .status(400)
            .send({ error: 'Missing required fields: owner, repo, cloneUrl' });
        }

        const newRepo = await repoRepo.createRepo({ owner, repo, cloneUrl });
        return reply.status(201).send({ data: newRepo });
      } catch (error) {
        if (error instanceof Error && error.message.includes('already exists')) {
          return reply.status(409).send({ error: (error as Error).message });
        }
        fastify.log.error(error, 'POST /repos error');
        return reply.status(500).send({ error: 'Failed to create repository' });
      }
    }
  );

  // GET /repos/:owner/:repo
  fastify.get<{ Params: { owner: string; repo: string } }>(
    '/repos/:owner/:repo',
    async (request, reply) => {
      try {
        const { owner, repo } = request.params;
        const repository = await repoRepo.getRepo(owner, repo);

        if (!repository) {
          return reply.status(404).send({ error: 'Repository not found' });
        }

        return reply.status(200).send({ data: repository });
      } catch (error) {
        fastify.log.error(error, 'GET /repos/:owner/:repo error');
        return reply.status(500).send({ error: 'Failed to fetch repository' });
      }
    }
  );

  // DELETE /repos/:owner/:repo
  fastify.delete<{ Params: { owner: string; repo: string } }>(
    '/repos/:owner/:repo',
    async (request, reply) => {
      try {
        const { owner, repo } = request.params;
        const repository = await repoRepo.getRepo(owner, repo);

        if (!repository) {
          return reply.status(404).send({ error: 'Repository not found' });
        }

        // 廃止した Tasks が残した bare・worktree も消す。Orgs の clone（hub）には触れない
        const workspacePath = path.join(WORKSPACES_ROOT, owner, repo);
        try {
          await fs.rm(workspacePath, { recursive: true, force: true });
        } catch (err) {
          fastify.log.error(err, 'Failed to delete workspace directory');
        }

        const success = await repoRepo.deleteRepo(repository.id);
        if (!success) {
          return reply.status(500).send({ error: 'Failed to delete repository' });
        }

        try {
          const ownerPath = path.join(WORKSPACES_ROOT, owner);
          const entries = await fs.readdir(ownerPath);
          if (entries.length === 0) {
            await fs.rmdir(ownerPath);
          }
        } catch {
          // Ignore cleanup errors
        }

        return reply.status(200).send({ data: { success: true } });
      } catch (error) {
        fastify.log.error(error, 'DELETE /repos/:owner/:repo error');
        return reply.status(500).send({ error: 'Failed to delete repository' });
      }
    }
  );

  // GET /owners
  fastify.get('/owners', async (_request, reply) => {
    try {
      const repos = await repoRepo.getRepos();

      const ownersMap = new Map<string, { name: string; repositories: typeof repos }>();

      for (const repo of repos) {
        if (!ownersMap.has(repo.owner)) {
          ownersMap.set(repo.owner, { name: repo.owner, repositories: [] });
        }
        ownersMap.get(repo.owner)!.repositories.push(repo);
      }

      const owners = Array.from(ownersMap.values());
      return reply.status(200).send({ data: { owners } });
    } catch (error) {
      fastify.log.error(error, 'Failed to get owners');
      return reply.status(500).send({ error: 'Failed to get owners' });
    }
  });
}
