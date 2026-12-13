import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

/**
 * Timing-safe string comparison via SHA-256
 */
function safeEqual(input, target) {
  if (typeof input !== 'string' || typeof target !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(input).digest();
  const hashB = crypto.createHash('sha256').update(target).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Persist updated API_KEY to .env file
 */
function updateEnvApiKey(newKey) {
  try {
    const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.env');
    if (fs.existsSync(envPath)) {
      let content = fs.readFileSync(envPath, 'utf8');
      if (/^API_KEY=.*$/m.test(content)) {
        content = content.replace(/^API_KEY=.*$/m, `API_KEY=${newKey}`);
      } else {
        content += `\nAPI_KEY=${newKey}\n`;
      }
      fs.writeFileSync(envPath, content, 'utf8');
    }
  } catch (err) {
    console.error('Failed to persist API_KEY to .env:', err);
  }
}

/**
 * Authentication endpoints for Rest API Developer Console
 */
export default async function authRoute(fastify) {
  // 1. Login menggunakan Kata Rahasia (Secret Passphrase)
  fastify.post('/auth/login', async (request, reply) => {
    const rawPass = request.body?.passphrase || request.headers['x-passphrase'] || '';
    const pass = String(rawPass).trim();

    if (pass && safeEqual(pass, config.adminPassphrase)) {
      return {
        success: true,
        message: 'Autentikasi berhasil',
        authenticated: true,
        role: 'admin',
        apiKey: config.apiKey
      };
    }

    reply.code(401).send({
      success: false,
      error: 'Kata rahasia salah atau tidak valid',
      authenticated: false,
      code: 'UNAUTHORIZED'
    });
  });

  // 2. Verifikasi status session aktif menggunakan API Key yang tersimpan
  fastify.post('/auth/verify', async (request, reply) => {
    const rawKey = request.body?.apiKey || request.headers['x-api-key'] || '';
    const key = String(rawKey).trim();

    if (key && safeEqual(key, config.apiKey)) {
      return {
        success: true,
        message: 'Sesi aktif dan terverifikasi',
        authenticated: true,
        role: 'admin'
      };
    }

    reply.code(401).send({
      success: false,
      error: 'Sesi tidak valid atau telah kedaluwarsa',
      authenticated: false,
      code: 'UNAUTHORIZED'
    });
  });

  // 3. Custom / Ganti API Key Baru (Hanya Admin yang Terotentikasi)
  fastify.post('/auth/apikey', async (request, reply) => {
    const rawKey = request.headers['x-api-key'] || request.body?.currentKey || '';
    const rawPass = request.headers['x-passphrase'] || request.body?.passphrase || '';
    const newApiKey = String(request.body?.newApiKey || '').trim();

    // Verifikasi hak akses admin via active API Key atau Passphrase
    const isKeyValid = rawKey && safeEqual(String(rawKey).trim(), config.apiKey);
    const isPassValid = rawPass && safeEqual(String(rawPass).trim(), config.adminPassphrase);

    if (!isKeyValid && !isPassValid) {
      reply.code(401).send({
        success: false,
        error: 'Akses ditolak: Autentikasi admin diperlukan untuk mengganti API Key',
        code: 'UNAUTHORIZED'
      });
      return;
    }

    // Validasi format newApiKey
    if (!newApiKey || newApiKey.length < 6 || newApiKey.length > 64) {
      reply.code(400).send({
        success: false,
        error: 'API Key baru harus memiliki panjang 6 sampai 64 karakter',
        code: 'INVALID_API_KEY'
      });
      return;
    }

    if (/\s/.test(newApiKey)) {
      reply.code(400).send({
        success: false,
        error: 'API Key baru tidak boleh mengandung spasi',
        code: 'INVALID_API_KEY'
      });
      return;
    }

    // Update in-memory & persist ke .env
    config.apiKey = newApiKey;
    updateEnvApiKey(newApiKey);

    return {
      success: true,
      message: 'API Key berhasil diperbarui secara permanen',
      apiKey: newApiKey
    };
  });
}
