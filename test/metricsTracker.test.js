import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { MetricsTracker, tracker } from '../src/services/metricsTracker.js';
import healthRoute from '../src/routes/health.js';
import { config } from '../src/config.js';

function jsonPayload(body) {
  return { body, size: Buffer.byteLength(body) };
}

test('MetricsTracker - should only track registered API routes', () => {
  const m = new MetricsTracker();

  assert.equal(m.shouldTrack('GET', '/api/v1/download/instagram'), true);
  assert.equal(m.shouldTrack('POST', '/api/v1/maker/brat'), true);

  assert.equal(m.shouldTrack('GET', '/api/v1/health'), false);
  assert.equal(m.shouldTrack('GET', '/api/v1/health/requests/1'), false);
  assert.equal(m.shouldTrack('POST', '/api/v1/auth/login'), false);
  assert.equal(m.shouldTrack('OPTIONS', '/api/v1/search'), false);
  assert.equal(m.shouldTrack('GET', null), false);
  assert.equal(m.shouldTrack('GET', '/favicon.ico'), false);
  assert.equal(m.shouldTrack('GET', '/'), false);
  assert.equal(m.shouldTrack('GET', '/maker-studio'), false);
});

test('MetricsTracker - should ignore untracked requests entirely', () => {
  const m = new MetricsTracker();

  m.record('GET', '/api/v1/health', 200, 5, '127.0.0.1', { route: '/api/v1/health' });
  m.record('POST', '/api/v1/auth/login', 200, 5, '127.0.0.1', { route: '/api/v1/auth/login' });
  m.record('GET', '/unknown', 404, 5, '127.0.0.1', { route: null });
  m.record('OPTIONS', '/api/v1/search', 204, 2, '127.0.0.1', { route: '/api/v1/search' });

  const stats = m.getStats();
  assert.equal(stats.total, 0);
  assert.equal(stats.history.length, 0);
});

test('MetricsTracker - should store JSON output and strip it from stats', () => {
  const m = new MetricsTracker();
  const body = '{"success":true,"data":{"hello":"world"}}';

  m.record('GET', '/api/v1/search?q=golang', 200, 12.345, '10.0.0.1', {
    route: '/api/v1/search',
    payload: jsonPayload(body)
  });

  const stats = m.getStats();
  assert.equal(stats.total, 1);
  assert.equal(stats.success, 1);
  assert.equal(stats.history.length, 1);

  const [entry] = stats.history;
  assert.equal(entry.route, '/api/v1/search');
  assert.equal(entry.hasOutput, true);
  assert.equal(entry.outputBytes, body.length);
  assert.equal(entry.outputTruncated, false);
  assert.equal(entry.output, undefined, 'output harus dibuang dari /health stats');

  const detail = m.getEntry(entry.id);
  assert.equal(detail.output, body);
});

test('MetricsTracker - should mark oversized output as truncated instead of storing it', () => {
  const m = new MetricsTracker();
  const big = 'x'.repeat(m.maxOutputBytes + 10);

  m.record('GET', '/api/v1/search?q=big', 200, 30, '10.0.0.2', {
    route: '/api/v1/search',
    payload: jsonPayload(big)
  });

  const [entry] = m.getStats().history;
  assert.equal(entry.hasOutput, false);
  assert.equal(entry.outputTruncated, true);
  assert.equal(entry.outputBytes, big.length);
  assert.equal(m.getEntry(entry.id).output, null);
});

test('MetricsTracker - should redact API key from recorded path', () => {
  const m = new MetricsTracker();

  m.record('GET', '/api/v1/search?q=test&apiKey=super-secret&token=abc123', 200, 8, '10.0.0.3', {
    route: '/api/v1/search',
    payload: jsonPayload('{"success":true}')
  });

  const [entry] = m.getStats().history;
  assert.match(entry.path, /apiKey=\*\*\*/);
  assert.match(entry.path, /token=\*\*\*/);
  assert.ok(!entry.path.includes('super-secret'));
  assert.ok(!entry.path.includes('abc123'));
});

test('Health detail route - should require API key and return stored output', async () => {
  const body = '{"success":true,"result":"ok"}';

  tracker.record('GET', '/api/v1/search?q=detail&apiKey=secret', 200, 9.5, '10.0.0.4', {
    route: '/api/v1/search',
    payload: jsonPayload(body)
  });
  const entry = tracker.getStats().history[0];

  const app = Fastify();
  await app.register(healthRoute, { prefix: '/api/v1' });

  const unauthorized = await app.inject({
    method: 'GET',
    url: '/api/v1/health/requests/' + entry.id
  });
  assert.equal(unauthorized.statusCode, 401);

  const ok = await app.inject({
    method: 'GET',
    url: '/api/v1/health/requests/' + entry.id,
    headers: { 'x-api-key': config.apiKey }
  });
  assert.equal(ok.statusCode, 200);
  const payload = JSON.parse(ok.payload);
  assert.equal(payload.success, true);
  assert.equal(payload.request.output, body);

  const missing = await app.inject({
    method: 'GET',
    url: '/api/v1/health/requests/999999',
    headers: { 'x-api-key': config.apiKey }
  });
  assert.equal(missing.statusCode, 404);

  await app.close();
});
