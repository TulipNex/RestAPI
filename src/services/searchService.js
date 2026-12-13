import https from 'node:https';
import * as cheerio from 'cheerio';
import { searchCache, raceFirstValid } from '../utils/quickCache.js';

function cleanText(text) {
  return (text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Decode Bing click redirect URL (/ck/a?!&&...&u=a1<base64>&...)
 */
function decodeBingUrl(rawUrl) {
  try {
    if (!rawUrl.includes('/ck/a?')) return rawUrl;
    const parsed = new URL(rawUrl);
    const uParam = parsed.searchParams.get('u');
    if (uParam && uParam.startsWith('a1')) {
      const base64Str = uParam.slice(2);
      return Buffer.from(base64Str, 'base64').toString('utf8');
    }
  } catch {}
  return rawUrl;
}

/**
 * Scrape Bing Search HTML
 * Highly reliable across Indonesian networks (no blocking, direct extraction)
 */
export async function searchBing(query, limit = 5) {
  return new Promise((resolve) => {
    const options = {
      hostname: 'www.bing.com',
      port: 443,
      path: `/search?q=${encodeURIComponent(query)}&count=${Math.min(limit + 5, 20)}`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
      }
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          const $ = cheerio.load(body);
          const results = [];

          $('li.b_algo').each((_, el) => {
            if (results.length >= limit) return false;
            const $el = $(el);
            const $a = $el.find('h2 a');
            const title = cleanText($a.text());
            let rawHref = $a.attr('href') || '';
            const targetUrl = decodeBingUrl(rawHref);
            const snippet = cleanText($el.find('.b_caption p, .b_algoSlug, p').first().text());

            if (title && targetUrl && targetUrl.startsWith('http')) {
              results.push({
                title,
                url: targetUrl,
                snippet: snippet || title,
                publishedDate: null
              });
            }
          });

          resolve(results);
        } catch {
          resolve([]);
        }
      });
    });

    req.on('error', () => resolve([]));
    req.end();
  });
}

/**
 * Scrape DuckDuckGo HTML Lite (Works when hosted internationally e.g. XMPanels/Germany)
 */
export async function searchDuckDuckGo(query, limit = 5) {
  return new Promise((resolve) => {
    const postData = `q=${encodeURIComponent(query)}&b=`;
    const options = {
      hostname: 'html.duckduckgo.com',
      port: 443,
      path: '/html/',
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData),
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    };

    const req = https.request(options, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400) {
        return resolve([]); // Blocked or redirect
      }

      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          const $ = cheerio.load(body);
          const results = [];

          $('.result').each((_, el) => {
            if (results.length >= limit) return false;
            const $el = $(el);
            const $link = $el.find('.result__title a');
            const title = cleanText($link.text());
            let rawHref = $link.attr('href') || '';

            let targetUrl = rawHref;
            if (rawHref.includes('uddg=')) {
              try {
                const parsed = new URL(rawHref, 'https://duckduckgo.com');
                const decoded = parsed.searchParams.get('uddg');
                if (decoded) targetUrl = decoded;
              } catch {}
            } else if (rawHref.startsWith('//')) {
              targetUrl = 'https:' + rawHref;
            }

            const snippet = cleanText($el.find('.result__snippet').text());

            if (title && targetUrl && targetUrl.startsWith('http')) {
              results.push({
                title,
                url: targetUrl,
                snippet,
                publishedDate: null
              });
            }
          });

          resolve(results);
        } catch {
          resolve([]);
        }
      });
    });

    req.on('error', () => resolve([]));
    req.write(postData);
    req.end();
  });
}

/**
 * Universal Search dispatcher with auto-fallback & parallel racing
 */
export async function executeSearch(query, limit = 5, engine = 'auto') {
  if (!query || typeof query !== 'string' || !query.trim()) {
    throw new Error('Query parameter "q" is required');
  }

  const cleanQuery = query.trim();
  const cappedLimit = Math.min(Math.max(parseInt(limit, 10) || 5, 1), 15);
  const cacheKey = `search:${engine}:${cappedLimit}:${cleanQuery.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return { ...cached, fromCache: true };

  let results = [];
  let usedEngine = engine;

  if (engine === 'duckduckgo') {
    results = await searchDuckDuckGo(cleanQuery, cappedLimit);
  } else if (engine === 'bing') {
    results = await searchBing(cleanQuery, cappedLimit);
  } else {
    // 'auto' mode: jalankan DuckDuckGo & Bing secara paralel (race)
    try {
      const winner = await raceFirstValid([
        async () => {
          const r = await searchDuckDuckGo(cleanQuery, cappedLimit);
          if (r && r.length > 0) return { engine: 'duckduckgo', results: r };
          throw new Error('DDG empty');
        },
        async () => {
          const r = await searchBing(cleanQuery, cappedLimit);
          if (r && r.length > 0) return { engine: 'bing', results: r };
          throw new Error('Bing empty');
        }
      ], res => res && res.results && res.results.length > 0, 'Web Search');

      usedEngine = winner.engine;
      results = winner.results;
    } catch {
      // Jika kedua engine gagal/kosong, coba Bing sebagai fallback terakhir
      results = await searchBing(cleanQuery, cappedLimit);
      usedEngine = 'bing';
    }
  }

  const response = {
    success: true,
    engine: usedEngine,
    query: cleanQuery,
    count: results.length,
    results
  };

  if (results.length > 0) {
    searchCache.set(cacheKey, response, 300); // 5 menit
  }

  return response;
}
