import { authenticate } from '../middleware/auth.js';
import { SpotifyService } from '../services/spotifyService.js';
import { LyricsService } from '../services/lyricsService.js';
import { ShazamService } from '../services/shazamService.js';

export default async function toolsRoutes(fastify, options) {
  // Apply API Key auth middleware
  fastify.addHook('preHandler', authenticate);

  /**
   * Spotify Track Search
   * GET /api/v1/spotify/search?q=...&limit=...
   * GET /api/v1/tools/spotify-search?q=...&limit=...
   */
  const handleSpotifySearch = async (request, reply) => {
    const query = request.query.q || request.query.query;
    const limit = request.query.limit;
    if (!query) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'q' (kata kunci lagu/artis) wajib disertakan.",
        code: 'MISSING_PARAM'
      });
    }

    try {
      return await SpotifyService.search(query, limit);
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'SPOTIFY_SEARCH_FAILED'
      });
    }
  };

  fastify.get('/spotify/search', handleSpotifySearch);
  fastify.get('/tools/spotify-search', handleSpotifySearch);

  /**
   * LRC Lyrics Finder
   * GET /api/v1/tools/lyrics?q=...&limit=...&type=all|plain|synced
   */
  fastify.get('/tools/lyrics', async (request, reply) => {
    const query = request.query.q || request.query.query;
    const limit = request.query.limit;
    const type = request.query.type;
    if (!query) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'q' (judul lagu/artis) wajib disertakan.",
        code: 'MISSING_PARAM'
      });
    }

    try {
      return await LyricsService.search(query, limit, type);
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'LYRICS_SEARCH_FAILED'
      });
    }
  });

  /**
   * Shazam Song Recognition
   * GET /api/v1/tools/shazam?url=...
   * POST /api/v1/tools/shazam { url: "..." }
   */
  const handleShazam = async (request, reply) => {
    const audioUrl = request.query.url || request.body?.url;
    const audioBase64 = request.body?.audio || request.body?.data;
    let input = audioUrl;
    if (audioBase64) {
      input = Buffer.from(audioBase64, 'base64');
    }
    if (!input) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'url' atau 'audio' base64 wajib disertakan.",
        code: 'MISSING_PARAM'
      });
    }

    try {
      const res = await ShazamService.recognize(input);
      if (!res.success) {
        return reply.code(404).send(res);
      }
      return res;
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'SHAZAM_RECOGNIZE_FAILED'
      });
    }
  };

  fastify.get('/tools/shazam', handleShazam);
  fastify.post('/tools/shazam', handleShazam);
}
