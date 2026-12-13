import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import fs from 'node:fs';
import authRoute from '../src/routes/auth.js';
import { config } from '../src/config.js';

// Test-only credentials (never real secrets; assertRequiredConfig is server-startup only)
const TEST_API_KEY = 'test-api-key-do-not-use-in-production';
const TEST_PASSPHRASE = 'test-passphrase-do-not-use';
config.apiKey = TEST_API_KEY;
config.adminPassphrase = TEST_PASSPHRASE;

test('Auth Login - should accept valid secret passphrase', async () => {
  const app = Fastify();
  await app.register(authRoute, { prefix: '/api/v1' });

  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { 'content-type': 'application/json' },
    payload: { passphrase: TEST_PASSPHRASE }
  });

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.payload);
  assert.equal(data.success, true);
  assert.equal(data.authenticated, true);
  assert.equal(data.role, 'admin');
  assert.equal(data.apiKey, config.apiKey);
  await app.close();
});

test('Auth Login - should reject invalid secret passphrase', async () => {
  const app = Fastify();
  await app.register(authRoute, { prefix: '/api/v1' });

  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { 'content-type': 'application/json' },
    payload: { passphrase: 'wrong-passphrase-for-test' }
  });

  assert.equal(res.statusCode, 401);
  const data = JSON.parse(res.payload);
  assert.equal(data.success, false);
  assert.equal(data.authenticated, false);
  assert.equal(data.code, 'UNAUTHORIZED');
  await app.close();
});

test('Auth Verify - should verify active session with valid API Key', async () => {
  const app = Fastify();
  await app.register(authRoute, { prefix: '/api/v1' });

  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/verify',
    headers: { 'content-type': 'application/json' },
    payload: { apiKey: config.apiKey }
  });

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.payload);
  assert.equal(data.success, true);
  assert.equal(data.authenticated, true);
  await app.close();
});

test('Auth Custom API Key - should reject unauthorized user', async () => {
  const app = Fastify();
  await app.register(authRoute, { prefix: '/api/v1' });

  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/apikey',
    headers: { 'content-type': 'application/json' },
    payload: { newApiKey: 'my_custom_key_123' }
  });

  assert.equal(res.statusCode, 401);
  const data = JSON.parse(res.payload);
  assert.equal(data.success, false);
  assert.equal(data.code, 'UNAUTHORIZED');
  await app.close();
});

test('Auth Custom API Key - should successfully update API key when authenticated', async () => {
  const app = Fastify();
  await app.register(authRoute, { prefix: '/api/v1' });

  // The endpoint persists the new key to .env on disk; snapshot and restore it so tests never pollute the real file.
  const envPath = new URL('../.env', import.meta.url);
  const envBackup = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : null;

  const customKey = 'flora_custom_key_999';
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/apikey',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.apiKey
    },
    payload: { newApiKey: customKey }
  });

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.payload);
  assert.equal(data.success, true);
  assert.equal(data.apiKey, customKey);
  assert.equal(config.apiKey, customKey);

  // Restore key back to test value and restore .env file contents
  config.apiKey = TEST_API_KEY;
  if (envBackup !== null) fs.writeFileSync(envPath, envBackup, 'utf8');
  await app.close();
});
