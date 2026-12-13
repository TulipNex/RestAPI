import 'dotenv/config';

export const config = {
  port: parseInt(process.env.PORT || process.env.SERVER_PORT || '5022', 10),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  apiKey: process.env.API_KEY || '',
  adminPassphrase: process.env.ADMIN_PASSPHRASE || '',
  downloaderSeedHex: process.env.DOWNLOADER_SEED_HEX || '',
  rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX || '100', 10),
  rateLimitWindowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
  enablePuppeteer: process.env.ENABLE_PUPPETEER === 'true',
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '15000', 10),
};

/**
 * Fail-fast validation, dipanggil sekali saat startup server.
 * Sengaja tidak dijalankan pada import agar unit test tidak bergantung pada .env asli.
 * Hanya menyebut nama variabel yang hilang, tidak pernah mencetak nilai secret.
 */
export function assertRequiredConfig() {
  const missing = [];
  if (!config.apiKey) missing.push('API_KEY');
  if (!config.adminPassphrase) missing.push('ADMIN_PASSPHRASE');
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. ` +
      'Set them in .env (see .env.example). Refusing to start with insecure defaults.'
    );
  }
  if (config.downloaderSeedHex && !/^[0-9a-fA-F]{32}$/.test(config.downloaderSeedHex)) {
    throw new Error('DOWNLOADER_SEED_HEX must be 32 hex characters (16 bytes) when set.');
  }
}
