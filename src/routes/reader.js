import { extractArticle } from '../services/readerService.js';
import { authenticate } from '../middleware/auth.js';
import { config } from '../config.js';

export default async function readerRoute(fastify) {
  // Pre-handler hook for auth protection
  fastify.addHook('preHandler', authenticate);

  // GET /api/v1/reader?url=...&format=markdown
  fastify.get('/reader', async (request, reply) => {
    const { url, format } = request.query;
    if (!url) {
      reply.code(400).send({
        success: false,
        error: 'Query parameter "url" is required',
        code: 'MISSING_PARAM'
      });
      return;
    }

    return await extractArticle(url, format, config.requestTimeoutMs);
  });

  // POST /api/v1/reader { "url": "...", "format": "markdown" }
  fastify.post('/reader', async (request, reply) => {
    const { url, format } = request.body || {};
    if (!url) {
      reply.code(400).send({
        success: false,
        error: 'Body field "url" is required',
        code: 'MISSING_PARAM'
      });
      return;
    }

    return await extractArticle(url, format, config.requestTimeoutMs);
  });
}
