import { Readable } from 'node:stream';
import { authenticate } from '../middleware/auth.js';
import { TiktokViewerService } from '../services/tiktokViewerService.js';

/**
 * TikTok Viewer (tik.ninja) — profil & konten TikTok publik tanpa login.
 *
 * GET|POST /api/v1/tiktok-viewer?q=@username&type=profile&count=12&cursor=0
 * GET|POST /api/v1/tiktok-viewer/post?url=https://www.tiktok.com/@user/video/123
 * GET      /api/v1/tiktok-viewer/download?token=...&filename=tiktok.mp4
 */
export default async function tiktokViewerRoutes(fastify) {
  fastify.addHook('preHandler', authenticate);

  const readParam = (request, names) => {
    for (const name of names) {
      const value = request.query?.[name] ?? request.body?.[name];
      if (value !== undefined && value !== null && String(value).trim() !== '') return value;
    }
    return undefined;
  };

  const handleBrowse = async (request, reply) => {
    const q = readParam(request, ['q', 'username', 'user', 'handle', 'url', 'profile']);
    if (!q) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'q' wajib diisi (username, @handle, atau URL TikTok).",
        code: 'MISSING_PARAM'
      });
    }

    try {
      return await TiktokViewerService.browse(String(q), {
        type: readParam(request, ['type', 'tab']),
        cursor: readParam(request, ['cursor']),
        count: readParam(request, ['count', 'limit'])
      });
    } catch (err) {
      const status = err.code === 'MISSING_PARAM' || err.code === 'INVALID_PARAM' ? 400
        : err.code === 'TIKTOK_NOT_FOUND' ? 404
        : 422;
      return reply.code(status).send({
        success: false,
        error: err.message,
        code: err.code || 'TIKTOK_VIEWER_FAILED'
      });
    }
  };

  fastify.get('/tiktok-viewer', handleBrowse);
  fastify.post('/tiktok-viewer', handleBrowse);
  fastify.get('/tikview', handleBrowse);
  fastify.post('/tikview', handleBrowse);

  const handlePost = async (request, reply) => {
    const q = readParam(request, ['url', 'q', 'id', 'video_id']);
    if (!q) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'url' atau 'id' wajib diisi.",
        code: 'MISSING_PARAM'
      });
    }

    try {
      return await TiktokViewerService.postDetail(String(q));
    } catch (err) {
      return reply.code(err.code === 'TIKTOK_NOT_FOUND' ? 404 : 422).send({
        success: false,
        error: err.message,
        code: err.code || 'TIKTOK_POST_FAILED'
      });
    }
  };

  fastify.get('/tiktok-viewer/post', handlePost);
  fastify.post('/tiktok-viewer/post', handlePost);

  const handleDownload = async (request, reply) => {
    const token = readParam(request, ['token', 'play_token']);
    if (!token) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'token' wajib diisi (ambil dari field download_token/audio_token).",
        code: 'MISSING_PARAM'
      });
    }

    const rawName = String(readParam(request, ['filename', 'name']) || 'tiktok.mp4');
    const filename = rawName.replace(/[^\w.\-]+/g, '_').slice(-120) || 'tiktok.mp4';

    try {
      const upstream = await TiktokViewerService.streamDownload(String(token), filename);
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const contentLength = upstream.headers.get('content-length');

      reply.header('Content-Type', contentType);
      reply.header('Content-Disposition', `attachment; filename="${filename}"`);
      reply.header('Cache-Control', 'no-store');
      if (contentLength) reply.header('Content-Length', contentLength);

      return reply.send(Readable.fromWeb(upstream.body));
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: err.code || 'DOWNLOAD_FAILED'
      });
    }
  };

  fastify.get('/tiktok-viewer/download', handleDownload);
}
