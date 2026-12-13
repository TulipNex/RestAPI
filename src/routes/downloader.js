import { authenticate } from '../middleware/auth.js';
import { DownloaderService } from '../services/downloaderService.js';

export default async function downloaderRoutes(fastify, options) {
  // Apply API Key auth middleware to all downloader routes
  fastify.addHook('preHandler', authenticate);

  /**
   * Universal Auto-detect Downloader
   * GET /api/v1/download?url=...
   * POST /api/v1/download { url: "..." }
   */
  const handleUniversal = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl || typeof targetUrl !== 'string') {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'url' wajib disertakan.",
        code: 'MISSING_PARAM'
      });
    }

    try {
      const data = await DownloaderService.autoDetect(targetUrl.trim());
      return data;
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };

  fastify.get('/download', handleUniversal);
  fastify.post('/download', handleUniversal);

  /**
   * Platform Specific: TikTok
   * GET /api/v1/download/tiktok?url=...
   */
  const handleTikTok = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.tiktok(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/tiktok', handleTikTok);
  fastify.post('/download/tiktok', handleTikTok);

  /**
   * Platform Specific: Instagram
   * GET /api/v1/download/instagram?url=...
   */
  const handleInstagram = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.instagram(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/instagram', handleInstagram);
  fastify.post('/download/instagram', handleInstagram);

  /**
   * Platform Specific: Facebook
   * GET /api/v1/download/facebook?url=...
   */
  const handleFacebook = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.facebook(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/facebook', handleFacebook);
  fastify.post('/download/facebook', handleFacebook);

  /**
   * Platform Specific: Twitter / X
   * GET /api/v1/download/twitter?url=...
   */
  const handleTwitter = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.twitter(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/twitter', handleTwitter);
  fastify.post('/download/twitter', handleTwitter);

  /**
   * Platform Specific: YouTube
   * GET /api/v1/download/youtube?url=...
   */
  const handleYouTube = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.youtube(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/youtube', handleYouTube);
  fastify.post('/download/youtube', handleYouTube);

  /**
   * Platform Specific: Pinterest
   * GET /api/v1/download/pinterest?url=...
   */
  const handlePinterest = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.pinterest(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/pinterest', handlePinterest);
  fastify.post('/download/pinterest', handlePinterest);

  /**
   * Platform Specific: Threads
   * GET /api/v1/download/threads?url=...
   */
  const handleThreads = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.threads(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/threads', handleThreads);
  fastify.post('/download/threads', handleThreads);

  /**
   * Platform Specific: BK Video Embed
   * GET /api/v1/download/bk?url=...
   * POST /api/v1/download/bk { url: "..." }
   */
  const handleBk = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.bk(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED',
        ...(err.details ? { details: err.details } : {})
      });
    }
  };
  fastify.get('/download/bk', handleBk);
  fastify.post('/download/bk', handleBk);

  /**
   * Platform Specific: Spotify Track Downloader
   * GET /api/v1/download/spotify?url=...
   * POST /api/v1/download/spotify { url: "..." }
   */
  const handleSpotify = async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.spotify(targetUrl.trim());
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'SPOTIFY_DOWNLOAD_FAILED'
      });
    }
  };
  fastify.get('/download/spotify', handleSpotify);
  fastify.post('/download/spotify', handleSpotify);

  /**
   * Platform Specific: Stock Photo Downloader (Shutterstock, Getty Images, iStock)
   * GET /api/v1/download/stock?url=...&type=...
   * POST /api/v1/download/stock { url: "...", type: "..." }
   */
  const handleStock = (defaultType) => async (request, reply) => {
    const targetUrl = request.query.url || request.body?.url;
    const type = request.query.type || request.body?.type || defaultType;
    if (!targetUrl) {
      return reply.code(400).send({ success: false, error: "Parameter 'url' wajib disertakan.", code: 'MISSING_PARAM' });
    }
    try {
      return await DownloaderService.stock(targetUrl.trim(), type);
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'STOCK_DOWNLOAD_FAILED'
      });
    }
  };
  fastify.get('/download/stock', handleStock());
  fastify.post('/download/stock', handleStock());
  fastify.get('/download/shutterstock', handleStock('shutterstock'));
  fastify.post('/download/shutterstock', handleStock('shutterstock'));
  fastify.get('/download/getty', handleStock('getty'));
  fastify.post('/download/getty', handleStock('getty'));
  fastify.get('/download/istock', handleStock('istock'));
  fastify.post('/download/istock', handleStock('istock'));
}
