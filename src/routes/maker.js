import { authenticate } from '../middleware/auth.js';
import { MakerService } from '../services/makerService.js';

export default async function makerRoutes(fastify, options) {
  // Apply API Key auth middleware (kecuali GET config yang dapat dibaca publik oleh Maker Studio)
  fastify.addHook('preHandler', async (request, reply) => {
    const path = request.url.split('?')[0];
    if (request.method === 'GET' && (path.endsWith('/brat/config') || path.endsWith('/smeme/config'))) {
      return; // Izinkan read config publik
    }
    return authenticate(request, reply);
  });

  /**
   * Brat Generator (Local Canvas)
   * GET  /api/v1/maker/brat?text=...&type=image|video&format=json|raw&bgColor=...&textColor=...&blur=...
   * POST /api/v1/maker/brat { text: "...", type: "image", format: "json", ... }
   */
  const handleBrat = async (request, reply) => {
    const text = request.query.text || request.query.q || request.body?.text || request.body?.q;
    const type = request.query.type || request.body?.type || 'image';
    const format = (request.query.format || request.body?.format || 'json').toLowerCase();
    const maxChars = request.query.maxChars || request.query.maxCharsPerLine ||
                     request.body?.maxChars || request.body?.maxCharsPerLine;
    const maxCharsNum = maxChars ? parseInt(maxChars, 10) : null;

    // Parameter overrides dinamis per-request
    const overrides = {
      bgColor: request.query.bgColor || request.query.bg || request.body?.bgColor || request.body?.bg,
      textColor: request.query.textColor || request.query.color || request.body?.textColor || request.body?.color,
      blur: request.query.blur !== undefined ? parseFloat(request.query.blur) : (request.body?.blur !== undefined ? parseFloat(request.body?.blur) : null),
      fontFamily: request.query.font || request.query.fontFamily || request.body?.font || request.body?.fontFamily,
      align: request.query.align || request.body?.align,
      vAlign: request.query.vAlign || request.query.valign || request.body?.vAlign || request.body?.valign
    };

    if (!text) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'text' wajib disertakan.",
        code: 'MISSING_PARAM'
      });
    }

    try {
      const res = await MakerService.generateBrat(text, type, maxCharsNum, overrides);

      // Jika format meminta binary langsung (raw media)
      if (format === 'raw' || format === 'media' || format === 'binary') {
        reply.type(res.contentType);
        reply.header('Cache-Control', 'public, max-age=3600');
        return res.buffer;
      }

      // Default: format respon JSON profesional & terstruktur
      const base64Data = res.buffer.toString('base64');
      const dataUrl = `data:${res.contentType};base64,${base64Data}`;
      const protocol = request.protocol || 'https';
      const host = request.hostname || 'florago.dnsp.my.id';
      const directUrl = `${protocol}://${host}/api/v1/maker/brat?text=${encodeURIComponent(res.text)}&type=${res.type}&format=raw`;

      return {
        success: true,
        service: 'flora-maker',
        maker: 'brat',
        type: res.type,
        content_type: res.contentType,
        size_bytes: res.buffer.length,
        data_url: dataUrl,
        direct_url: directUrl,
        from_cache: !!res.fromCache,
        text: res.text,
        metadata: {
          width: res.width || 512,
          height: res.height || 512,
          font_family: res.fontFamily || 'Arial Narrow',
          background_color: res.bgColor || '#8ace00',
          text_color: res.textColor || '#000000',
          blur: res.blur ?? 2,
          lines_count: res.linesCount || 1
        }
      };
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'BRAT_GENERATION_FAILED'
      });
    }
  };

  fastify.get('/maker/brat', handleBrat);
  fastify.post('/maker/brat', handleBrat);

  /**
   * Brat Configuration Management
   * GET  /api/v1/maker/brat/config  - Ambil konfigurasi brat aktif
   * POST /api/v1/maker/brat/config  - Simpan konfigurasi brat baru secara permanen
   */
  fastify.get('/maker/brat/config', async (request, reply) => {
    return {
      success: true,
      config: MakerService.getBratConfig()
    };
  });

  fastify.post('/maker/brat/config', async (request, reply) => {
    try {
      const newConfig = request.body?.config || request.body;
      const saved = await MakerService.setBratConfig(newConfig);
      return {
        success: true,
        message: 'Konfigurasi Brat berhasil disimpan dan aktif!',
        config: saved
      };
    } catch (err) {
      return reply.code(400).send({
        success: false,
        error: err.message,
        code: 'INVALID_CONFIG'
      });
    }
  });

  /**
   * Sticker Meme (Smeme) Generator (Local Canvas)
   * GET  /api/v1/maker/smeme?imageUrl=...&top=...&bottom=...&format=json|raw
   * POST /api/v1/maker/smeme { imageUrl: "...", top: "...", bottom: "...", format: "json" }
   */
  const handleSmeme = async (request, reply) => {
    const imageUrl = request.query.imageUrl || request.query.image_url || request.query.url ||
                     request.body?.imageUrl || request.body?.image_url || request.body?.url;
    const imageBase64 = request.body?.imageBase64 || request.body?.image_base64 || request.body?.image;
    const top = request.query.top ?? request.body?.top ?? '';
    const bottom = request.query.bottom ?? request.body?.bottom ?? '';
    const font = request.query.font || request.body?.font || null;
    const format = (request.query.format || request.body?.format || 'json').toLowerCase();

    // Overrides dinamis per-request
    const overrides = {
      textColor: request.query.textColor || request.query.color || request.body?.textColor || request.body?.color,
      strokeColor: request.query.strokeColor || request.query.stroke || request.body?.strokeColor || request.body?.stroke,
      strokeWidth: request.query.strokeWidth !== undefined ? parseFloat(request.query.strokeWidth) : (request.body?.strokeWidth !== undefined ? parseFloat(request.body?.strokeWidth) : undefined),
      marginTop: request.query.marginTop !== undefined ? parseFloat(request.query.marginTop) : (request.body?.marginTop !== undefined ? parseFloat(request.body?.marginTop) : undefined),
      marginBottom: request.query.marginBottom !== undefined ? parseFloat(request.query.marginBottom) : (request.body?.marginBottom !== undefined ? parseFloat(request.body?.marginBottom) : undefined),
      align: request.query.align || request.body?.align
    };

    if (!imageUrl && !imageBase64) {
      return reply.code(400).send({
        success: false,
        error: "Parameter 'imageUrl' atau 'imageBase64' wajib disertakan.",
        code: 'MISSING_PARAM'
      });
    }

    try {
      const res = await MakerService.generateSmeme({
        imageUrl,
        imageBase64,
        top,
        bottom,
        font,
        overrides
      });

      // Jika format meminta binary langsung
      if (format === 'raw' || format === 'media' || format === 'binary') {
        reply.type(res.contentType);
        reply.header('Cache-Control', 'public, max-age=3600');
        return res.buffer;
      }

      // Default: format respon JSON profesional & terstruktur
      const base64Data = res.buffer.toString('base64');
      const dataUrl = `data:${res.contentType};base64,${base64Data}`;
      const protocol = request.protocol || 'https';
      const host = request.hostname || 'florago.dnsp.my.id';
      const directUrl = `${protocol}://${host}/api/v1/maker/smeme?imageUrl=${encodeURIComponent(imageUrl || '')}&top=${encodeURIComponent(res.top)}&bottom=${encodeURIComponent(res.bottom)}&format=raw`;

      return {
        success: true,
        service: 'flora-maker',
        maker: 'smeme',
        content_type: res.contentType,
        size_bytes: res.buffer.length,
        data_url: dataUrl,
        direct_url: directUrl,
        from_cache: !!res.fromCache,
        top: res.top,
        bottom: res.bottom,
        metadata: {
          width: res.width,
          height: res.height,
          font_family: res.fontFamily || 'Impact',
          text_color: res.textColor || '#ffffff',
          stroke_color: res.strokeColor || '#000000',
          stroke_width: res.strokeWidth || 6
        }
      };
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'SMEME_GENERATION_FAILED'
      });
    }
  };

  fastify.get('/maker/smeme', handleSmeme);
  fastify.post('/maker/smeme', handleSmeme);

  /**
   * Smeme Configuration Management
   * GET  /api/v1/maker/smeme/config  - Ambil konfigurasi smeme aktif
   * POST /api/v1/maker/smeme/config  - Simpan konfigurasi smeme baru secara permanen
   */
  fastify.get('/maker/smeme/config', async (request, reply) => {
    return {
      success: true,
      config: MakerService.getSmemeConfig()
    };
  });

  fastify.post('/maker/smeme/config', async (request, reply) => {
    try {
      const newConfig = request.body?.config || request.body;
      const saved = await MakerService.setSmemeConfig(newConfig);
      return {
        success: true,
        message: 'Konfigurasi Smeme berhasil disimpan dan aktif!',
        config: saved
      };
    } catch (err) {
      return reply.code(400).send({
        success: false,
        error: err.message,
        code: 'INVALID_CONFIG'
      });
    }
  });
}
