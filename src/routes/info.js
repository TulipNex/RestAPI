import { authenticate } from '../middleware/auth.js';
import { SembakoService } from '../services/sembakoService.js';
import { FootballService } from '../services/footballService.js';

export default async function infoRoutes(fastify, options) {
  // Apply API Key auth middleware
  fastify.addHook('preHandler', authenticate);

  /**
   * PIHPS BI Sembako & Harga Pangan
   * GET /api/v1/info/sembako?provinsi=...&periode=...&start_date=...&end_date=...
   * GET /api/v1/info/sembako/provinces (daftar provinsi)
   */
  fastify.get('/info/sembako/provinces', async (request, reply) => {
    try {
      const provinces = await SembakoService.getProvinces();
      return {
        success: true,
        count: provinces.length,
        data: provinces
      };
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'PIHPS_PROVINCES_FAILED'
      });
    }
  });

  fastify.get('/info/sembako', async (request, reply) => {
    const province = request.query.provinsi || request.query.province || request.query.daerah;
    const period = request.query.periode || request.query.period || request.query.range || request.query.tanggal || request.query.tgl;
    const startDate = request.query.start_date || request.query.startDate;
    const endDate = request.query.end_date || request.query.endDate;

    try {
      return await SembakoService.getPrice(province, period, startDate, endDate);
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'PIHPS_PRICE_FAILED'
      });
    }
  });

  /**
   * 1. Sepak Bola: Klasemen Liga (Standings)
   * GET /api/v1/football/standings?league=...
   * GET /api/v1/info/football/standings
   * GET /api/v1/info/klasemen
   */
  const handleStandings = async (request, reply) => {
    const league = request.query.league || request.query.liga || request.query.code;
    try {
      return await FootballService.getStandings(league);
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'FOOTBALL_STANDINGS_FAILED'
      });
    }
  };
  fastify.get('/football/standings', handleStandings);
  fastify.get('/info/football/standings', handleStandings);
  fastify.get('/info/klasemen', handleStandings);

  /**
   * 2. Sepak Bola: Jadwal Pertandingan (Schedule / Fixtures)
   * GET /api/v1/football/schedule?league=...
   * GET /api/v1/info/football/schedule
   * GET /api/v1/info/jadwal
   */
  const handleSchedule = async (request, reply) => {
    const league = request.query.league || request.query.liga || request.query.code;
    try {
      return await FootballService.getSchedule(league);
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'FOOTBALL_SCHEDULE_FAILED'
      });
    }
  };
  fastify.get('/football/schedule', handleSchedule);
  fastify.get('/info/football/schedule', handleSchedule);
  fastify.get('/info/jadwal', handleSchedule);

  /**
   * 3. Sepak Bola: Hasil Pertandingan (Results)
   * GET /api/v1/football/results?league=...
   * GET /api/v1/info/football/results
   * GET /api/v1/info/hasil
   */
  const handleResults = async (request, reply) => {
    const league = request.query.league || request.query.liga || request.query.code;
    try {
      return await FootballService.getResults(league);
    } catch (err) {
      return reply.code(422).send({
        success: false,
        error: err.message,
        code: 'FOOTBALL_RESULTS_FAILED'
      });
    }
  };
  fastify.get('/football/results', handleResults);
  fastify.get('/info/football/results', handleResults);
  fastify.get('/info/hasil', handleResults);

  /**
   * Universal /info/football router (Backward-compatible)
   * GET /api/v1/info/football?league=...&type=standings|schedule|results
   */
  fastify.get('/info/football', async (request, reply) => {
    const type = (request.query.type || 'standings').toLowerCase();
    if (type === 'schedule' || type === 'fixtures' || type === 'jadwal') {
      return handleSchedule(request, reply);
    }
    if (type === 'results' || type === 'hasil' || type === 'score' || type === 'skor') {
      return handleResults(request, reply);
    }
    return handleStandings(request, reply);
  });
}
