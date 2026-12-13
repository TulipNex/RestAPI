import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config, assertRequiredConfig } from './config.js';
import { errorHandler } from './middleware/errorHandler.js';
import { tracker } from './services/metricsTracker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dashboardHtml = fs.readFileSync(path.join(__dirname, 'views', 'index.html'), 'utf8');
const faviconPath = path.join(__dirname, 'views', 'favicon.ico');
const logoPath = path.join(__dirname, 'views', 'logo.png');
const faviconBuf = fs.existsSync(faviconPath) ? fs.readFileSync(faviconPath) : null;
const logoBuf = fs.existsSync(logoPath) ? fs.readFileSync(logoPath) : null;
const thumbnailPath = path.join(__dirname, 'views', 'thumbnail.png');
const thumbnailBuf = fs.existsSync(thumbnailPath) ? fs.readFileSync(thumbnailPath) : null;

// Fail-fast: refuse to start without required secrets in .env
try {
  assertRequiredConfig();
} catch (err) {
  console.error(`[config] ${err.message}`);
  process.exit(1);
}

// Route handlers
import healthRoute from './routes/health.js';
import searchRoute from './routes/search.js';
import readerRoute from './routes/reader.js';
import downloaderRoute from './routes/downloader.js';
import toolsRoute from './routes/tools.js';
import infoRoute from './routes/info.js';
import authRoute from './routes/auth.js';
import makerRoute from './routes/maker.js';
import tiktokViewerRoute from './routes/tiktokViewer.js';

const app = Fastify({
  logger: {
    level: config.isProd ? 'info' : 'debug',
    transport: config.isProd
      ? undefined
      : {
          target: 'pino-pretty',
          options: {
            translateTime: 'HH:MM:ss Z',
            ignore: 'pid,hostname'
          }
        }
  },
  bodyLimit: 15728640 // 15MB payload limit
});

// Hook untuk mencatat request duration, status code & statistik
const responsePayloads = new WeakMap();
const MAX_PAYLOAD_CAPTURE = 256 * 1024; // hard cap agar tidak menyimpan string raksasa

app.addHook('onSend', async (request, reply, payload) => {
  const route = request.routeOptions?.url || null;
  if (!tracker.shouldTrack(request.method, route)) return payload;

  const contentType = String(reply.getHeader('content-type') || '');
  if (!contentType.includes('json')) return payload;

  const size = typeof payload === 'string'
    ? Buffer.byteLength(payload)
    : (Buffer.isBuffer(payload) ? payload.length : -1);
  if (size < 0) return payload;

  responsePayloads.set(request, {
    body: size <= MAX_PAYLOAD_CAPTURE ? payload.toString() : null,
    size
  });
  return payload;
});

app.addHook('onResponse', async (request, reply) => {
  const duration = reply.elapsedTime;
  const ip = request.headers['x-forwarded-for'] || request.socket.remoteAddress;
  tracker.record(request.method, request.url, reply.statusCode, duration, ip, {
    route: request.routeOptions?.url || null,
    payload: responsePayloads.get(request)
  });
});

// Centralized error handler
app.setErrorHandler(errorHandler);

// Plugins
await app.register(cors, {
  origin: true // Allow cross-origin requests
});

await app.register(rateLimit, {
  max: config.rateLimitMax,
  timeWindow: config.rateLimitWindowMs,
  errorResponseBuilder: (request, context) => ({
    success: false,
    error: `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)} seconds.`,
    code: 'RATE_LIMIT_EXCEEDED'
  })
});

// Static Assets: Favicon & Logo
app.get('/favicon.ico', async (request, reply) => {
  if (!faviconBuf) return reply.code(404).send('Favicon not found');
  reply.type('image/x-icon');
  reply.header('Cache-Control', 'public, max-age=86400');
  return faviconBuf;
});

app.get('/logo.png', async (request, reply) => {
  if (!logoBuf) return reply.code(404).send('Logo not found');
  reply.type('image/png');
  reply.header('Cache-Control', 'public, max-age=86400');
  return logoBuf;
});

app.get('/thumbnail.png', async (request, reply) => {
  const buf = thumbnailBuf || logoBuf;
  if (!buf) return reply.code(404).send('Thumbnail not found');
  reply.type('image/png');
  reply.header('Cache-Control', 'public, max-age=86400');
  return buf;
});

// Maker Studio visual configurator
app.get('/maker-studio', async (request, reply) => {
  reply.type('text/html; charset=utf-8');
  reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
  return fs.readFileSync(path.join(__dirname, 'views', 'maker-studio.html'), 'utf8');
});
app.get('/maker-configurator', async (request, reply) => {
  reply.type('text/html; charset=utf-8');
  reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
  return fs.readFileSync(path.join(__dirname, 'views', 'maker-studio.html'), 'utf8');
});

// Root route: Tampilkan Interactive Web Dashboard jika diakses browser (HTML) atau crawler WhatsApp/medsos, atau JSON jika API client
app.get('/', async (request, reply) => {
  const accept = request.headers.accept || '';
  const userAgent = (request.headers['user-agent'] || '').toLowerCase();
  const isCrawler = /whatsapp|facebookexternalhit|meta-externalagent|telegrambot|twitterbot|discordbot|slackbot|bot|crawler/i.test(userAgent);

  if (accept.includes('text/html') || isCrawler) {
    reply.type('text/html; charset=utf-8');
    try {
      return fs.readFileSync(path.join(__dirname, 'views', 'index.html'), 'utf8');
    } catch {
      return dashboardHtml;
    }
  }
  return {
    success: true,
    service: 'flora-gateway-api',
    status: 'online',
    version: '1.0.0',
    documentation: '/api/v1/health'
  };
});

// Register API Routes under prefix /api/v1
app.register(healthRoute, { prefix: '/api/v1' });
app.register(searchRoute, { prefix: '/api/v1' });
app.register(readerRoute, { prefix: '/api/v1' });
app.register(downloaderRoute, { prefix: '/api/v1' });
app.register(toolsRoute, { prefix: '/api/v1' });
app.register(infoRoute, { prefix: '/api/v1' });
app.register(authRoute, { prefix: '/api/v1' });
app.register(makerRoute, { prefix: '/api/v1' });
app.register(tiktokViewerRoute, { prefix: '/api/v1' });

// Graceful Shutdown
const signals = ['SIGINT', 'SIGTERM'];
signals.forEach((signal) => {
  process.on(signal, async () => {
    app.log.info(`Received ${signal}, closing server...`);
    try {
      await app.close();
      app.log.info('Server successfully closed.');
      process.exit(0);
    } catch (err) {
      app.log.error(err, 'Error during server shutdown:');
      process.exit(1);
    }
  });
});

try {
  await import('playwright-core');
} catch {
  try {
    const { execSync } = await import('node:child_process');
    execSync('npm install playwright-core', { stdio: 'inherit', timeout: 180000 });
    app.log.info('playwright-core installed');
  } catch (err) {
    app.log.warn('playwright-core install failed: ' + String(err.message || err).slice(0,200));
  }
}
try {
  const { execSync } = await import('node:child_process');
  const out = execSync('command -v chromium || command -v chromium-browser || command -v google-chrome || command -v chrome || echo NO_BROWSER; ls /usr/bin 2>/dev/null | grep -iE "chrom|firefox" || true', { encoding: 'utf8', timeout: 5000 });
  app.log.info('BROWSER_CHECK: ' + String(out).replace(/\n/g,' ').slice(0,500));
} catch (err) {
  app.log.warn('BROWSER_CHECK failed: ' + String(err.message || err).slice(0,200));
}

try {
  await import('abogus');
} catch {
  try {
    const { execSync } = await import('node:child_process');
    execSync('npm install abogus tiktok-signature', { stdio: 'inherit', timeout: 180000 });
    app.log.info('signature packages installed');
  } catch (err) {
    app.log.warn('signature packages install failed: ' + String(err.message || err).slice(0,200));
  }
}

// Start Server
try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(`🚀 Flora Gateway API listening on http://${config.host}:${config.port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
