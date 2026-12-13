import test from 'node:test';
import assert from 'node:assert/strict';
import { executeSearch } from '../src/services/searchService.js';
import { extractArticle } from '../src/services/readerService.js';

test('Search Service - should perform a search query and return structured results', async () => {
  const query = 'indonesia gempa hari ini';
  const result = await executeSearch(query, 3);

  assert.equal(result.success, true);
  assert.ok(['duckduckgo', 'bing'].includes(result.engine));
  assert.equal(result.query, query);
  assert.ok(Array.isArray(result.results));
  assert.ok(result.results.length > 0, 'Expected at least 1 search result');
  
  const first = result.results[0];
  assert.ok(typeof first.title === 'string' && first.title.length > 0);
  assert.ok(first.url.startsWith('http'));
});

test('Reader Service - should parse an article URL and return clean markdown', async () => {
  const url = 'https://example.com';
  const result = await extractArticle(url, 'markdown');

  assert.equal(result.success, true);
  assert.ok(result.title.includes('Example Domain'));
  assert.ok(result.contentMarkdown.length > 0);
  assert.ok(typeof result.siteName === 'string');
});
