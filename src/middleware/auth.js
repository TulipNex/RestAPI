import { config } from '../config.js';

/**
 * Authentication Hook / Middleware for Fastify
 * Validates 'X-API-Key' header, 'Authorization: Bearer <KEY>', or query param 'apiKey'/'apikey'/'api_key'
 */
export async function authenticate(request, reply) {
  // Allow health check to pass without authentication if desired, or protect everything under /api/v1
  // We skip authentication only for the root/docs if needed, but per PRD, all protected endpoints require it.
  const authHeader = request.headers['authorization'];
  const apiKeyHeader = request.headers['x-api-key'];
  const apiKeyQuery = request.query?.apiKey || request.query?.apikey || request.query?.api_key;

  let token = null;

  if (apiKeyHeader) {
    token = apiKeyHeader.trim();
  } else if (authHeader) {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      token = parts[1].trim();
    }
  } else if (apiKeyQuery) {
    token = String(apiKeyQuery).trim();
  }

  if (!token || token !== config.apiKey) {
    reply.code(401).send({
      success: false,
      error: 'Unauthorized: Invalid or missing API key',
      code: 'UNAUTHORIZED'
    });
    return reply;
  }
}
