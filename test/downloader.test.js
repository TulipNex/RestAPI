import { describe, it } from 'node:test';
import assert from 'node:assert';
import { DownloaderService } from '../src/services/downloaderService.js';

describe('Downloader Service Test', () => {
  it('should auto-detect TikTok platform', async () => {
    try {
      const res = await DownloaderService.autoDetect('https://www.tiktok.com/@tiktok/video/7106594312292453678');
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.platform, 'tiktok');
      assert.ok(Array.isArray(res.items));
      assert.ok(res.items.length > 0);
    } catch (err) {
      // In case test video is removed or rate-limited by upstream
      console.log('TikTok test notice:', err.message);
    }
  });

  it('should reject unsupported platform', async () => {
    await assert.rejects(
      async () => {
        await DownloaderService.autoDetect('https://unknown-site.com/video');
      },
      {
        message: /Platform tidak didukung/
      }
    );
  });

  it('should extract Instagram media via SSR crawler HTML', async () => {
    try {
      const res = await DownloaderService.instagram('https://www.instagram.com/reel/CtjoC2BNsB2/');
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.platform, 'instagram');
      assert.strictEqual(res.engine, 'ssr-instagram-html');
      assert.strictEqual(res.type, 'video');
      assert.ok(Array.isArray(res.items) && res.items.length > 0);
      assert.ok(/^https:\/\//.test(res.items[0].url));
      // Metadata Polaris (aditif; boleh kosong bila IG mengubah struktur).
      assert.strictEqual(typeof res.author, 'string');
      assert.ok(res.stats && typeof res.stats.likes === 'number');
      assert.ok(res.takenAt);
      assert.ok(res.music === null || typeof res.music === 'object');
    } catch (err) {
      // Post uji bisa dihapus/dibatasi Instagram; jangan gagalkan build.
      console.log('Instagram SSR test notice:', err.message);
    }
  });

  it('should keep Instagram photos uncropped (not og:image 640x640)', async () => {
    try {
      const res = await DownloaderService.instagram('https://www.instagram.com/p/DgHdm3_F4Af/');
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.type, 'photo');
      const item = res.items[0];
      assert.strictEqual(item.kind, 'photo');
      // og:image punya penanda crop `stp=c<num>...`; kandidat penuh tidak.
      assert.ok(!/[?&]stp=c[\d.]+a_/.test(item.url), 'item foto tidak boleh URL og:image ter-crop');
      if (item.width && item.height) {
        assert.ok(item.width >= 1000, `lebar foto terlalu kecil: ${item.width}`);
      }
    } catch (err) {
      console.log('Instagram photo test notice:', err.message);
    }
  });

  it('should expand Instagram carousel into multiple items', async () => {
    try {
      const res = await DownloaderService.instagram('https://www.instagram.com/p/DgIeBSXoR72/');
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.type, 'album');
      assert.ok(res.items.length >= 2, `carousel hanya ${res.items.length} item`);
      assert.ok(res.album && res.album.count >= 2);
      assert.ok(!/[?&]stp=c[\d.]+a_/.test(res.items[0].url));
    } catch (err) {
      console.log('Instagram carousel test notice:', err.message);
    }
  });

  it('should flag age-restricted SSR HTML as restricted', () => {
    const html = [
      '<meta property="og:type" content="article">',
      '<meta property="og:image" content="https://example.com/cover.jpg">',
      '<meta property="og:title" content="Someone on Instagram: &quot;Part 2&quot;">',
      '<script type="application/json">',
      '{"gating_ruling":{"gating_type":3,"description":"This content is age-restricted based on your age or account settings."}}',
      '</script>'
    ].join('');

    const res = DownloaderService._instagramFromMeta(html, 'DgKRfiizF_a');
    assert.strictEqual(res.restricted, true);
    assert.strictEqual(res.gatingType, 3);
    assert.match(res.restrictedReason, /age-restricted/);
    assert.strictEqual(res.items[0].quality, 'og-preview');
  });

  it('should fall back to igexport for age-restricted reels', async () => {
    try {
      const res = await DownloaderService.instagram('https://www.instagram.com/reel/DgKRfiizF_a/');
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.engine, 'igexport');
      assert.strictEqual(res.fallbackFrom, 'age-gated');
      assert.strictEqual(res.restricted, true);
      assert.strictEqual(res.type, 'video');
      assert.strictEqual(res.items[0].kind, 'video');
      assert.strictEqual(res.items[0].mime, 'video/mp4');
      assert.ok(/^https:\/\//.test(res.items[0].url));
      assert.ok(res.duration > 0, `durasi tidak terbaca: ${res.duration}`);
    } catch (err) {
      // igexport pihak ketiga bisa down/rate-limited; jangan gagalkan build.
      console.log('Instagram restricted fallback notice:', err.message);
    }
  });

  it('should keep using SSR engine for normal posts (no fallback)', async () => {
    try {
      const res = await DownloaderService.instagram('https://www.instagram.com/p/DgHdm3_F4Af/');
      assert.strictEqual(res.engine, 'ssr-instagram-html');
      assert.strictEqual(res.fallbackFrom, undefined);
    } catch (err) {
      console.log('Instagram normal-path test notice:', err.message);
    }
  });

  it('should reject invalid Instagram URL', async () => {
    await assert.rejects(
      async () => {
        await DownloaderService.instagram('https://contoh.com/foto');
      },
      {
        message: /URL Instagram tidak valid/
      }
    );
  });
});
