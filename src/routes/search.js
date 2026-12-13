import { executeSearch } from '../services/searchService.js';
import { DownloaderService } from '../services/downloaderService.js';
import { authenticate } from '../middleware/auth.js';

export default async function searchRoute(fastify) {
  // Pre-handler hook for auth protection
  fastify.addHook('preHandler', authenticate);

  // GET /api/v1/search?q=...&limit=5&engine=duckduckgo
  fastify.get('/search', async (request, reply) => {
    const { q, limit, engine } = request.query;
    return await executeSearch(q, limit, engine);
  });

  // POST /api/v1/search (accept JSON body)
  fastify.post('/search', async (request, reply) => {
    const { q, limit, engine } = request.body || {};
    return await executeSearch(q, limit, engine);
  });

  /**
   * TikTok Search (browser scraper)
   * GET /api/v1/search/tiktok?q=...&limit=12&pages=3&timeout=60
   */
  const handleTikTokSearch = async (request, reply) => {
    const q = request.query.q || request.query.query || request.body?.q || request.body?.query;
    const limit = request.query.limit || request.body?.limit;
    const pages = request.query.pages || request.body?.pages;
    const timeout = request.query.timeout || request.body?.timeout;
    if (!q) {
      return reply.code(400).send({ success: false, error: "Parameter 'q' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.tiktokSearch(q, { limit, pages, timeout });
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'TIKTOK_SEARCH_FAILED'
      });
    }
  };
  fastify.get('/search/tiktok', handleTikTokSearch);
  fastify.post('/search/tiktok', handleTikTokSearch);
}
