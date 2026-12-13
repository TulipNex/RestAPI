import os from 'os';
import { tracker } from '../services/metricsTracker.js';
import { authenticate } from '../middleware/auth.js';

export default async function healthRoute(fastify) {
  fastify.get('/health', async (request, reply) => {
    const memory = process.memoryUsage();
    const stats = tracker.getStats();

    return {
      success: true,
      service: 'flora-gateway-api',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      memory: {
        rssMB: Math.round((memory.rss / 1024 / 1024) * 100) / 100,
        heapUsedMB: Math.round((memory.heapUsed / 1024 / 1024) * 100) / 100,
        heapTotalMB: Math.round((memory.heapTotal / 1024 / 1024) * 100) / 100
      },
      stats: stats,
      system: {
        platform: process.platform,
        nodeVersion: process.version,
        loadAverage: os.loadavg()
      }
    };
  });

  // Detail output JSON satu request (dipakai tombol "JSON" di dashboard).
  // Diproteksi API key karena body respons bisa memuat data sensitif.
  fastify.get('/health/requests/:id', { preHandler: authenticate }, async (request, reply) => {
    const entry = tracker.getEntry(request.params.id);
    if (!entry) {
      return reply.code(404).send({
        success: false,
        error: 'Request tidak ditemukan atau sudah keluar dari riwayat.',
        code: 'REQUEST_NOT_FOUND'
      });
    }

    return {
      success: true,
      request: entry
    };
  });
}
