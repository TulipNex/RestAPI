import { parseHTML } from 'linkedom';
import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-'
});

turndown.remove(['script', 'style', 'nav', 'footer', 'iframe', 'noscript', 'svg']);

/**
 * Fetch webpage and extract clean article in Markdown/Text using native fetch
 * @param {string} urlString 
 * @param {string} format 'markdown' | 'text'
 * @param {number} timeoutMs
 */
export async function extractArticle(urlString, format = 'markdown', timeoutMs = 15000) {
  let parsedUrl;
  try {
    parsedUrl = new URL(urlString);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('URL must use http or https protocol');
    }
  } catch (err) {
    throw new Error(`Invalid URL format: ${err.message}`);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(parsedUrl.href, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,id;q=0.8'
      },
      signal: controller.signal,
      redirect: 'follow'
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw new Error(`Failed to fetch URL, server responded with HTTP ${response.status}`);
  }

  const html = await response.text();

  // Parse HTML DOM using lightweight linkedom
  const { document } = parseHTML(html);

  // Use Readability to extract main content
  const reader = new Readability(document, {
    charThreshold: 20
  });
  const article = reader.parse();

  if (!article) {
    throw new Error('Unable to parse article content from this page');
  }

  const title = article.title || document.querySelector('title')?.textContent?.trim() || '';
  const byline = article.byline || null;
  const siteName = article.siteName || parsedUrl.hostname;

  let contentOutput = '';
  if (format === 'text') {
    contentOutput = article.textContent?.replace(/\s+/g, ' ').trim() || '';
  } else {
    // Convert article HTML to clean markdown
    contentOutput = turndown.turndown(article.content || '');
  }

  return {
    success: true,
    title,
    byline,
    siteName,
    contentMarkdown: contentOutput,
    length: contentOutput.length
  };
}
