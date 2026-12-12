import type { FastifyInstance } from 'fastify';
import { getOwnerAvatar, isValidOwner } from '../lib/owner-avatar.js';

export async function ownersRoutes(fastify: FastifyInstance) {
  // GET /owners/:owner/avatar - GitHub の owner アバター（キャッシュ付き）。
  // 取得できなければ 404（web 側で頭文字のアイコンを出す）
  fastify.get<{ Params: { owner: string } }>('/owners/:owner/avatar', async (request, reply) => {
    const { owner } = request.params;
    if (!isValidOwner(owner)) {
      return reply.status(400).send({ error: 'Invalid owner' });
    }
    const avatar = await getOwnerAvatar(owner);
    if (!avatar) {
      return reply.status(404).send({ error: 'Avatar not available' });
    }
    return reply
      .header('Cache-Control', 'private, max-age=300')
      .type(avatar.contentType)
      .send(avatar.data);
  });
}
