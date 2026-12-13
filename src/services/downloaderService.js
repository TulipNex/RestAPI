import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import * as cheerio from 'cheerio';
import { SpotifyService } from './spotifyService.js';
import { StockService } from './stockService.js';
import { mediaCache, raceFirstValid } from '../utils/quickCache.js';
import { config } from '../config.js';

const execFileAsync = promisify(execFile);

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const seedHex = config.downloaderSeedHex || '';
const keyBytes = /^[0-9a-fA-F]{32}$/.test(seedHex) ? Buffer.from(seedHex, 'hex') : Buffer.alloc(16);

export class DownloaderService {
  /**
   * Helper fetch JSON with timeout & headers
   */
  static async fetchJson(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 15000);
    try {
      const res = await fetch(url, {
        ...options,
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'application/json, text/plain, */*',
          ...options.headers
        },
        signal: controller.signal
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }
      return await res.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * 1. TikTok Downloader (Optimized: Parallel Race TikWM + FAA + Cache)
   */
  static async tiktok(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') {
      throw new Error('URL TikTok tidak valid');
    }

    const cacheKey = `tt:${targetUrl.trim()}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    // Pre-resolve shortlink redirect (vt.tiktok.com / vm.tiktok.com)
    let cleanUrl = targetUrl;
    try {
      if (/vt\.tiktok\.com|vm\.tiktok\.com/.test(targetUrl)) {
        const headRes = await fetch(targetUrl, {
          redirect: 'follow',
          signal: AbortSignal.timeout(3500),
          headers: { 'User-Agent': DEFAULT_UA }
        });
        if (headRes.url && !headRes.url.includes('/?_r=')) {
          cleanUrl = headRes.url;
        }
      }
    } catch {
      // jika resolve gagal, tetap gunakan targetUrl
    }

    const result = await raceFirstValid([
      () => this._tiktokTikWM(cleanUrl),
      () => this._tiktokFAA(cleanUrl)
    ], res => res && res.success && Array.isArray(res.items) && res.items.length > 0, 'TikTok Downloader');

    mediaCache.set(cacheKey, result, 600); // 10 menit
    return result;
  }

  static async _tiktokTikWM(cleanUrl) {
    const data = await this.fetchJson(`https://www.tikwm.com/api/?url=${encodeURIComponent(cleanUrl)}&hd=1`, { timeoutMs: 5000 });
    if (data && data.code === 0 && data.data) {
      const d = data.data;
      if (Array.isArray(d.images) && d.images.length > 0) {
        return {
          success: true,
          platform: 'tiktok',
          engine: 'tikwm',
          type: 'album',
          title: d.title || 'TikTok Photos',
          author: d.author?.nickname || d.author?.unique_id || 'TikTok User',
          cover: d.cover,
          music: d.music,
          items: d.images.map(img => ({ url: img, kind: 'photo' }))
        };
      }
      const videoUrl = d.hdplay || d.play || d.wmplay;
      if (videoUrl) {
        return {
          success: true,
          platform: 'tiktok',
          engine: 'tikwm',
          type: 'video',
          title: d.title || 'TikTok Video',
          author: d.author?.nickname || d.author?.unique_id || 'TikTok User',
          duration: d.duration || 0,
          cover: d.cover || d.origin_cover,
          music: d.music,
          items: [{ url: videoUrl, kind: 'video', quality: d.hdplay ? 'HD' : 'SD' }]
        };
      }
    }
    throw new Error(`TikWM: ${data?.msg || 'returned no valid media'}`);
  }

  static async _tiktokFAA(cleanUrl) {
    const data = await this.fetchJson(`https://api-faa.my.id/faa/tiktok?url=${encodeURIComponent(cleanUrl)}`, { timeoutMs: 5500 });
    if (data && data.status && data.result) {
      const r = data.result;
      if (Array.isArray(r.images) && r.images.length > 0) {
        return {
          success: true,
          platform: 'tiktok',
          engine: 'faa',
          type: 'album',
          title: r.title || 'TikTok Photos',
          author: r.author?.nickname || r.author?.username || 'TikTok User',
          cover: r.cover,
          items: r.images.map(img => ({ url: img, kind: 'photo' }))
        };
      }
      const videoUrl = r.alternatives?.sd || r.data || r.alternatives?.hd || r.alternatives?.selected;
      if (videoUrl) {
        return {
          success: true,
          platform: 'tiktok',
          engine: 'faa',
          type: 'video',
          title: r.title || 'TikTok Video',
          author: r.author?.nickname || r.author?.username || 'TikTok User',
          cover: r.cover,
          items: [{ url: videoUrl, kind: 'video' }]
        };
      }
    }
    throw new Error('FAA: returned no valid media');
  }

  /**
   * 2. Instagram Downloader (SSR only, tanpa API pihak ketiga)
   *
   * Instagram hanya mengirim HTML server-rendered bila request memakai
   * User-Agent crawler. HTML itu memuat JSON Polaris (image_versions2,
   * video_versions, carousel_media, caption, user, dll) — sumber utama.
   *
   * PENTING: meta og:image adalah thumbnail CROP 640x640 (param stp=...),
   * jadi JANGAN dipakai untuk item foto. Jalur og:* hanya fallback terakhir.
   */
  static async instagram(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') {
      throw new Error('URL Instagram tidak valid');
    }

    const { shortcode } = this._instagramShortcode(targetUrl);
    const cacheKey = `ig:${shortcode}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    let result = null;
    let ssrError = null;

    try {
      result = await this._instagramSSR(targetUrl);
    } catch (err) {
      ssrError = err;
    }

    // Konten age-restricted hanya mengirim og:image (cover crop) ke pengunjung
    // tanpa login. Engine igexport masih bisa mengambil media aslinya.
    const degraded = !result || result.items.every(item => item.quality === 'og-preview');

    if (degraded) {
      try {
        const fallback = await this._instagramIgExport(targetUrl);
        const merged = this._instagramMergeFallback(fallback, result);
        mediaCache.set(cacheKey, merged, 300);
        return merged;
      } catch (fallbackError) {
        if (result?.restricted) {
          const error = new Error('Konten Instagram dibatasi usia (age-restricted) dan tidak tersedia tanpa login.');
          error.code = 'INSTAGRAM_AGE_GATED';
          error.details = {
            shortcode,
            gatingType: result.gatingType ?? null,
            reason: result.restrictedReason || null,
            fallbackEngine: 'igexport',
            fallbackError: fallbackError.message
          };
          throw error;
        }
        if (ssrError) throw ssrError;

        const error = new Error('Media Instagram tidak ditemukan. Post mungkin privat, sudah dihapus, atau dibatasi usia.');
        error.code = 'INSTAGRAM_MEDIA_NOT_FOUND';
        error.details = { shortcode, fallbackEngine: 'igexport', fallbackError: fallbackError.message };
        throw error;
      }
    }

    mediaCache.set(cacheKey, result, 300); // 5 menit; URL media IG bertanda tangan & cepat kadaluarsa
    return result;
  }

  /**
   * Ambil jenis URL (p/reel/tv) dan shortcode dari link Instagram.
   */
  static _instagramShortcode(targetUrl) {
    const match = String(targetUrl).match(/instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
    if (!match) {
      throw new Error('URL Instagram tidak valid. Gunakan link post/reel: https://www.instagram.com/p/<shortcode>/ atau https://www.instagram.com/reel/<shortcode>/');
    }
    const kind = match[1].toLowerCase();
    return { kind: kind === 'reels' ? 'reel' : kind, shortcode: match[2] };
  }

  /**
   * Decode escape JSON yang ditanam di HTML Instagram (\/ , \u0025, \u0026, &amp;).
   */
  static _instagramCleanUrl(raw) {
    if (!raw) return null;
    return raw
      .replace(/\\u0025/g, '%')
      .replace(/\\u0026/g, '&')
      .replace(/\\\//g, '/')
      .replace(/&amp;/g, '&');
  }

  /**
   * Decode HTML entity pada nilai meta og:* (&amp; &quot; &#x27; &#39;).
   */
  static _instagramEntity(value) {
    if (value === null || value === undefined) return null;
    return String(value)
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
  }

  /**
   * Fetch halaman Instagram memakai UA crawler (prerender SSR hanya untuk bot).
   */
  static async _instagramFetchHtml(pageUrl) {
    const crawlerUAs = [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'TelegramBot (like TwitterBot)'
    ];

    let lastError = null;

    for (const userAgent of crawlerUAs) {
      try {
        const res = await fetch(pageUrl, {
          headers: {
            'User-Agent': userAgent,
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'en-US,en;q=0.9'
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(8000)
        });

        if (!res.ok) {
          lastError = new Error(`Instagram HTTP ${res.status}`);
          continue;
        }

        const body = await res.text();
        if (/property="og:(?:title|image|video)"/.test(body) || /"image_versions2":/.test(body) || /"video_versions":/.test(body)) {
          return body;
        }
        lastError = new Error('Instagram hanya mengirim shell SPA (data SSR tidak tersedia)');
      } catch (err) {
        lastError = new Error(`Gagal mengambil halaman Instagram: ${err.message}`);
      }
    }

    throw new Error(lastError ? lastError.message : 'Instagram tidak mengembalikan data SSR');
  }

  /**
   * Cari node media utama di JSON Polaris (script application/json).
   */
  static _instagramFindMedia(html, shortcode) {
    const scripts = [...html.matchAll(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)];
    let fallback = null;

    for (const script of scripts) {
      const raw = script[1];
      if (!raw.includes('image_versions2')) continue;

      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        continue;
      }

      const seen = new Set();
      const stack = [data];

      while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== 'object' || seen.has(node)) continue;
        seen.add(node);

        if (
          !Array.isArray(node) &&
          node.media_type !== undefined &&
          node.image_versions2 &&
          Array.isArray(node.image_versions2.candidates)
        ) {
          if (node.code === shortcode) return node;
          if (!fallback) fallback = node;
        }

        for (const value of Object.values(node)) {
          if (value && typeof value === 'object') stack.push(value);
        }
      }
    }

    return fallback;
  }

  /**
   * Kandidat gambar terbaik: UTAMAKAN yang tidak ter-crop (stp=c...).
   * og:image = 640x640 crop, kandidat JSON = resolusi penuh.
   */
  static _instagramPickImage(node) {
    const candidates = Array.isArray(node?.image_versions2?.candidates)
      ? node.image_versions2.candidates.filter(c => c && c.url)
      : [];
    if (candidates.length === 0) return null;

    const isCropped = (url) => /[?&]stp=c[\d.]+a_/.test(url);
    const uncropped = candidates.filter(c => !isCropped(c.url));
    const pool = uncropped.length > 0 ? uncropped : candidates;

    let best = pool[0];
    let bestArea = -1;
    for (const candidate of pool) {
      const area = (Number(candidate.width) || 0) * (Number(candidate.height) || 0);
      if (area > bestArea) {
        bestArea = area;
        best = candidate;
      }
    }

    return {
      url: this._instagramCleanUrl(best.url),
      width: Number(best.width) || null,
      height: Number(best.height) || null
    };
  }

  /**
   * Thumbnail kecil (untuk preview bot), pilih kandidat ~320px.
   */
  static _instagramThumb(node) {
    const candidates = Array.isArray(node?.image_versions2?.candidates)
      ? node.image_versions2.candidates.filter(c => c && c.url && Number(c.width) > 0)
      : [];
    if (candidates.length === 0) return null;

    const sorted = [...candidates].sort((a, b) => (a.width * a.height) - (b.width * b.height));
    const pick = sorted.find(c => c.width >= 320) || sorted[sorted.length - 1];
    return this._instagramCleanUrl(pick.url);
  }

  /**
   * URL video kualitas terbaik. type 101 = tier tertinggi Instagram.
   */
  static _instagramPickVideo(node) {
    const versions = Array.isArray(node?.video_versions)
      ? node.video_versions.filter(v => v && v.url)
      : [];
    if (versions.length === 0) return null;

    const chosen = versions.find(v => Number(v.type) === 101) || versions[0];
    return {
      url: this._instagramCleanUrl(chosen.url),
      width: Number(chosen.width) || null,
      height: Number(chosen.height) || null
    };
  }

  /**
   * Durasi presisi dari DASH manifest (PT0H0M5.175S → 5.175 detik),
   * fallback ke parameter efg pada URL video.
   */
  static _instagramDuration(media) {
    const dash = typeof media?.video_dash_manifest === 'string' ? media.video_dash_manifest : '';
    const manifest = dash.match(/mediaPresentationDuration="PT(?:(\d+)H)?(?:(\d+)M)?([\d.]+)S"/);
    if (manifest) {
      const seconds = (Number(manifest[1]) || 0) * 3600 + (Number(manifest[2]) || 0) * 60 + (Number(manifest[3]) || 0);
      if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000) / 1000;
    }

    const rawUrl = media?.video_versions?.find(v => v?.url)?.url;
    if (rawUrl) {
      const efg = rawUrl.match(/[?&]efg=([^&]+)/);
      if (efg) {
        try {
          const payload = JSON.parse(Buffer.from(decodeURIComponent(efg[1]), 'base64url').toString('utf8'));
          if (payload && payload.duration_s) return Number(payload.duration_s);
        } catch {
          // abaikan; durasi opsional
        }
      }
    }

    return null;
  }

  /**
   * Info musik: klip berlisensi (music_info) atau audio original (original_sound_info).
   */
  static _instagramMusic(media) {
    const meta = media?.clips_metadata;
    if (!meta) return null;

    const info = meta.music_info;
    if (info) {
      const asset = info.music_asset_info || info;
      const artist = asset.display_artist || asset.ig_artist?.username || asset.musicians?.[0]?.username || null;
      const title = asset.title || asset.original_audio_title || null;
      if (title || artist) {
        return {
          title,
          artist,
          audioId: asset.audio_asset_id || info.audio_asset_id || null,
          isExplicit: Boolean(asset.is_explicit ?? info.is_explicit)
        };
      }
    }

    const sound = meta.original_sound_info;
    if (sound) {
      return {
        title: sound.original_audio_title || null,
        artist: sound.ig_artist?.username || null,
        audioId: sound.audio_asset_id || null,
        isExplicit: Boolean(sound.is_explicit)
      };
    }

    return null;
  }

  /**
   * Ringkas data author dari node media.
   */
  static _instagramAuthor(media) {
    const user = media?.user;
    if (!user) return { author: null, authorInfo: null };

    return {
      author: user.username || null,
      authorInfo: {
        username: user.username || null,
        fullName: user.full_name || null,
        verified: Boolean(user.is_verified),
        private: Boolean(user.is_private),
        id: user.pk || user.id || null,
        avatar: user.profile_pic_url || null
      }
    };
  }

  /**
   * Caption lengkap (tidak terpotong seperti og:title).
   */
  static _instagramCaption(media) {
    const caption = media?.caption;
    if (!caption) return null;

    const createdAt = Number(caption.created_at);
    return {
      text: caption.text || '',
      createdAt: Number.isFinite(createdAt) ? new Date(createdAt * 1000).toISOString() : null,
      isEdited: Boolean(media.caption_is_edited)
    };
  }

  /**
   * Satu item media (foto/video) dari node media atau anak carousel.
   */
  static _instagramItem(node) {
    const video = this._instagramPickVideo(node);
    if (video) {
      return {
        url: video.url,
        kind: 'video',
        mime: 'video/mp4',
        width: video.width || node.original_width || null,
        height: video.height || node.original_height || null,
        thumb: this._instagramThumb(node) || this._instagramPickImage(node)?.url || null,
        quality: 'source'
      };
    }

    const image = this._instagramPickImage(node);
    if (image) {
      return {
        url: image.url,
        kind: 'photo',
        mime: 'image/jpeg',
        width: image.width || node.original_width || null,
        height: image.height || node.original_height || null,
        thumb: this._instagramThumb(node) || image.url,
        quality: 'source'
      };
    }

    return null;
  }

  /**
   * Jalur fallback: parse meta og:* bila JSON Polaris tidak tersedia.
   * Catatan: og:image ter-crop 640x640 — hanya dipakai bila tidak ada jalan lain.
   */
  static _instagramFromMeta(html, shortcode) {
    const $ = cheerio.load(html);
    const meta = (prop) => this._instagramEntity($(`meta[property="${prop}"]`).attr('content') || null);

    const ogType = meta('og:type');
    const ogTitle = meta('og:title');
    const ogDesc = meta('og:description');
    const cover = meta('og:image');

    const videoUrl = meta('og:video:secure_url') || meta('og:video');

    const gatingMatch = html.match(/"gating_type":(\d+)/);
    const gatingReason = html.match(/"description":"([^"]*age-restricted[^"]*)"/i);

    let duration = null;
    const durationMatch = html.match(/duration_s\\?":(\d+(?:\.\d+)?)/);
    if (durationMatch) duration = Number(durationMatch[1]);

    let author = null;
    if (ogDesc) {
      const authorMatch = ogDesc.match(/-\s([A-Za-z0-9_.]+)\s+on\s/);
      if (authorMatch) author = authorMatch[1];
    }

    let title = ogTitle;
    if (title) {
      title = title.replace(/^.*?\bon Instagram:\s*"?/, '').replace(/"\s*$/, '').trim() || null;
    }

    const items = [];
    if (videoUrl) {
      items.push({ url: videoUrl, kind: 'video', mime: 'video/mp4', thumb: cover, quality: 'source' });
    } else if (cover) {
      items.push({ url: cover, kind: 'photo', mime: 'image/jpeg', thumb: cover, quality: 'og-preview' });
    }

    if (items.length === 0) {
      throw new Error('SSR Instagram: media tidak ditemukan. Post mungkin privat, sudah dihapus, atau jenis URL tidak didukung.');
    }

    return {
      success: true,
      platform: 'instagram',
      engine: 'ssr-instagram-html',
      type: items[0].kind,
      sourceType: ogType || null,
      shortcode,
      author,
      title,
      duration,
      restricted: Boolean(gatingMatch),
      gatingType: gatingMatch ? Number(gatingMatch[1]) : null,
      restrictedReason: gatingReason ? this._instagramEntity(gatingReason[1]) : null,
      cover: cover || items[0].url,
      items
    };
  }

  /**
   * Fallback pihak ketiga (igexport). Hanya dipakai saat SSR tidak mengirim
   * media asli (mis. konten age-restricted hanya memberi cover crop og:image).
   */
  static async _instagramIgExport(targetUrl) {
    const cleanUrl = String(targetUrl).split('?')[0].replace(/\/+$/, '') + '/';
    const api = `https://igexport.com/api/ig-photo/?url=${encodeURIComponent(cleanUrl)}`;

    let data;
    try {
      data = await this.fetchJson(api, {
        headers: { Referer: 'https://igexport.com/' },
        timeoutMs: 6000
      });
    } catch (err) {
      throw new Error(`igexport: ${err.message}`);
    }

    const rawItems = Array.isArray(data?.media?.items) ? data.media.items : [];
    const items = rawItems
      .filter(it => it && it.url)
      .map(it => {
        const isVideo = /video/i.test(String(it.type || '')) || /\.mp4(\?|$)/i.test(String(it.url));
        return {
          url: this._instagramCleanUrl(it.url),
          kind: isVideo ? 'video' : 'photo',
          mime: isVideo ? 'video/mp4' : 'image/jpeg',
          thumb: this._instagramAbsoluteUrl(it.thumbnailUrl),
          quality: 'igexport'
        };
      });

    if (items.length === 0) {
      throw new Error('igexport: tidak ada media yang ditemukan');
    }

    const video = items.find(item => item.kind === 'video');

    return {
      shortcode: data?.media?.shortcode || null,
      source: data?.source ?? null,
      type: items.length > 1 ? 'album' : items[0].kind,
      duration: this._instagramDurationFromUrl(video?.url),
      items
    };
  }

  /**
   * thumbnailUrl igexport bisa berupa path relatif (/api/signal-scan/...).
   */
  static _instagramAbsoluteUrl(raw) {
    if (!raw) return null;
    const value = this._instagramCleanUrl(raw);
    if (!value) return null;
    if (/^https?:\/\//i.test(value)) return value;
    return `https://igexport.com${value.startsWith('/') ? '' : '/'}${value}`;
  }

  /**
   * Durasi video dari parameter `efg` (base64url JSON) pada URL media.
   */
  static _instagramDurationFromUrl(rawUrl) {
    if (!rawUrl) return null;
    const efg = String(rawUrl).match(/[?&]efg=([^&]+)/);
    if (!efg) return null;

    try {
      const payload = JSON.parse(Buffer.from(decodeURIComponent(efg[1]), 'base64url').toString('utf8'));
      const seconds = Number(payload?.duration_s);
      return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) / 1000 : null;
    } catch {
      return null;
    }
  }

  /**
   * Gabungkan metadata SSR (author, caption, cover) dengan media dari igexport.
   */
  static _instagramMergeFallback(fallback, ssr) {
    const items = fallback.items;
    const cover = items.find(item => item.thumb)?.thumb
      || ssr?.cover
      || items[0].url;

    return {
      success: true,
      platform: 'instagram',
      engine: 'igexport',
      fallbackFrom: ssr?.restricted ? 'age-gated' : 'ssr-degraded',
      type: fallback.type,
      sourceType: ssr?.sourceType || null,
      shortcode: fallback.shortcode || ssr?.shortcode || null,
      author: ssr?.author || null,
      authorInfo: ssr?.authorInfo || null,
      title: ssr?.title || null,
      caption: ssr?.caption || null,
      stats: ssr?.stats || null,
      takenAt: ssr?.takenAt || null,
      duration: fallback.duration ?? ssr?.duration ?? null,
      restricted: Boolean(ssr?.restricted),
      cover,
      items
    };
  }

  /**
   * Fetch halaman Instagram sebagai crawler lalu ekstrak media dari HTML SSR.
   */
  static async _instagramSSR(targetUrl) {
    const { kind, shortcode } = this._instagramShortcode(targetUrl);
    const pageUrl = `https://www.instagram.com/${kind}/${shortcode}/`;
    const html = await this._instagramFetchHtml(pageUrl);

    const $ = cheerio.load(html);
    const ogType = this._instagramEntity($('meta[property="og:type"]').attr('content') || null);

    const media = this._instagramFindMedia(html, shortcode);
    if (!media) {
      return this._instagramFromMeta(html, shortcode);
    }

    // Bangun item: carousel = semua anak, selain itu media tunggal.
    const items = [];
    if (media.media_type === 8 && Array.isArray(media.carousel_media)) {
      for (const child of media.carousel_media) {
        const item = this._instagramItem(child);
        if (item) {
          items.push({
            ...item,
            shortcode: child.code || null,
            mediaId: child.pk ? String(child.pk) : null
          });
        }
      }
    } else {
      const item = this._instagramItem(media);
      if (item) items.push(item);
    }

    if (items.length === 0) {
      throw new Error('SSR Instagram: media tidak ditemukan. Post mungkin privat, sudah dihapus, atau jenis URL tidak didukung.');
    }

    const { author, authorInfo } = this._instagramAuthor(media);
    const caption = this._instagramCaption(media);
    const takeAt = Number(media.taken_at);
    const likes = Number(media.like_count);
    const comments = Number(media.comment_count);
    const coverImage = this._instagramPickImage(media);

    const cover = coverImage?.url
      || this._instagramCleanUrl(media.image_versions2?.additional_candidates?.first_frame?.url || null)
      || items[0].thumb
      || items[0].url;

    const title = caption?.text
      ? caption.text.split('\n')[0].trim().slice(0, 300) || null
      : null;

    return {
      success: true,
      platform: 'instagram',
      engine: 'ssr-instagram-html',
      type: items.length > 1 ? 'album' : items[0].kind,
      sourceType: ogType || null,
      shortcode,
      mediaId: media.pk ? String(media.pk) : null,
      mediaType: media.media_type ?? null,
      productType: media.product_type || null,
      author,
      authorInfo,
      title,
      caption,
      stats: {
        likes: Number.isFinite(likes) ? likes : null,
        comments: Number.isFinite(comments) ? comments : null
      },
      takenAt: Number.isFinite(takeAt) ? new Date(takeAt * 1000).toISOString() : null,
      takenAtUnix: Number.isFinite(takeAt) ? takeAt : null,
      duration: this._instagramDuration(media),
      dimensions: {
        width: media.original_width ?? null,
        height: media.original_height ?? null
      },
      accessibilityCaption: media.accessibility_caption || null,
      music: this._instagramMusic(media),
      coauthors: Array.isArray(media.coauthor_producers)
        ? media.coauthor_producers.map(u => ({
            username: u?.username || null,
            fullName: u?.full_name || null,
            verified: Boolean(u?.is_verified)
          }))
        : [],
      location: media.location
        ? {
            name: media.location.name || media.location.address || null,
            address: media.location.address || null,
            lat: media.location.lat ?? null,
            lng: media.location.lng ?? null
          }
        : null,
      usertags: Array.isArray(media.usertags?.in)
        ? media.usertags.in.map(t => t?.user?.username).filter(Boolean)
        : [],
      album: media.media_type === 8 ? { count: items.length } : null,
      cover,
      items
    };
  }

  /**
   * 3. Facebook Downloader (Cached)
   * Engine: FAA (api-faa.my.id/faa/fbdownload)
   */
  static async facebook(targetUrl) {
    if (!targetUrl) throw new Error('URL Facebook tidak valid');
    const cacheKey = `fb:${targetUrl.trim()}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    try {
      const api = `https://api-faa.my.id/faa/fbdownload?url=${encodeURIComponent(targetUrl)}`;
      const data = await this.fetchJson(api, { timeoutMs: 7000 });
      if (data && data.status && data.result) {
        const r = data.result;
        const mediaUrl = r.media || r.video || r.url || r.hd || r.sd;
        if (mediaUrl) {
          const isVideo = /reel|\/videos?\/|watch|fb\.watch/i.test(targetUrl) || mediaUrl.includes('.mp4');
          const result = {
            success: true,
            platform: 'facebook',
            engine: 'faa',
            type: isVideo ? 'video' : 'photo',
            title: r.title || 'Facebook Media',
            cover: r.thumbnail,
            items: [
              {
                url: mediaUrl,
                kind: isVideo ? 'video' : 'photo'
              }
            ]
          };
          mediaCache.set(cacheKey, result, 600);
          return result;
        }
      }
      throw new Error('FAA: media Facebook tidak ditemukan');
    } catch (err) {
      throw new Error(`Gagal mengunduh Facebook: ${err.message}`);
    }
  }

  /**
   * 4. Twitter / X Downloader (Cached)
   * Engine: Xhancer API
   */
  static async twitter(targetUrl) {
    if (!targetUrl) throw new Error('URL Twitter tidak valid');
    const match = targetUrl.match(/status\/(\d+)/i);
    const tweetId = match ? match[1] : '';
    if (!tweetId) {
      throw new Error('URL Tweet tidak valid');
    }

    const cacheKey = `tw:${tweetId}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    try {
      const canonical = `https://x.com/i/status/${tweetId}`;
      const api = `https://xhancer.com/api/tweet?url=${encodeURIComponent(canonical)}`;
      const data = await this.fetchJson(api, {
        headers: { Referer: 'https://xhancer.com/x-twitter-viewer' },
        timeoutMs: 6000
      });

      const items = [];
      if (Array.isArray(data.videos)) {
        for (const v of data.videos) {
          let bestUrl = '';
          let maxBitrate = -1;
          for (const variant of v.variants || []) {
            if (variant.mime_type === 'video/mp4' && variant.bitrate > maxBitrate && variant.url) {
              bestUrl = variant.url;
              maxBitrate = variant.bitrate;
            }
          }
          if (!bestUrl && v.variants?.[0]?.url) {
            bestUrl = v.variants[0].url;
          }
          if (bestUrl) {
            items.push({ url: bestUrl, kind: 'video' });
          }
        }
      }

      if (Array.isArray(data.photos)) {
        for (const p of data.photos) {
          let origUrl = '';
          for (const variant of p.variants || []) {
            if (variant.quality === 'original' && variant.url) {
              origUrl = variant.url;
              break;
            }
          }
          if (!origUrl && p.variants?.[0]?.url) {
            origUrl = p.variants[0].url;
          }
          if (origUrl) {
            items.push({ url: origUrl, kind: 'photo' });
          }
        }
      }

      if (items.length === 0) {
        throw new Error('Tidak ada media video/foto pada Tweet ini');
      }

      const result = {
        success: true,
        platform: 'twitter',
        engine: 'xhancer',
        type: items.length > 1 ? 'album' : items[0].kind,
        title: data.text || 'Twitter / X Media',
        author: data.user?.screen_name || data.user?.name || '',
        items: items
      };
      mediaCache.set(cacheKey, result, 600);
      return result;
    } catch (err) {
      throw new Error(`Gagal mengunduh Twitter/X: ${err.message}`);
    }
  }

  /**
   * 5. Pinterest Downloader (Cached)
   * Engine: Direct Pinterest page (SSR) + fallback Klickpin
   */
  static async pinterest(targetUrl) {
    if (!targetUrl) throw new Error('URL Pinterest tidak valid');
    let canonicalUrl = String(targetUrl).trim();

    // Resolve shortlink pin.it
    if (/pin\.it/i.test(canonicalUrl)) {
      try {
        const resolveRes = await fetch(canonicalUrl, {
          redirect: 'follow',
          headers: { 'User-Agent': DEFAULT_UA },
          signal: AbortSignal.timeout(5000)
        });
        if (resolveRes.url) canonicalUrl = resolveRes.url;
      } catch {
        // tetap gunakan URL asli
      }
    }

    const pinMatch = canonicalUrl.match(/pinterest\.[^/]+\/pin\/(\d+)/i);
    const pinId = pinMatch ? pinMatch[1] : canonicalUrl;
    const cacheKey = `pin:${pinId}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    // Jalur utama: ambil halaman pin langsung (og:image / og:video / pinimg).
    let result = null;
    let primaryError = null;
    try {
      const html = await this._pinterestFetchHtml(canonicalUrl);
      result = this._pinterestParseHtml(html, pinId, canonicalUrl);
    } catch (err) {
      primaryError = err;
    }

    if (result && Array.isArray(result.items) && result.items.length > 0) {
      mediaCache.set(cacheKey, result, 600);
      return result;
    }

    // Fallback: Klickpin (endpoint terbaru).
    try {
      const fallback = await this._pinterestKlickpin(canonicalUrl);
      if (fallback && Array.isArray(fallback.items) && fallback.items.length > 0) {
        mediaCache.set(cacheKey, fallback, 600);
        return fallback;
      }
    } catch (fallbackError) {
      if (primaryError) throw primaryError;
      throw fallbackError;
    }

    if (primaryError) throw primaryError;
    throw new Error('Media Pinterest tidak ditemukan');
  }

  /**
   * Fetch halaman Pinterest dengan UA browser/crawler.
   */
  static async _pinterestFetchHtml(pageUrl) {
    const uas = [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    ];
    let lastError = null;
    for (const userAgent of uas) {
      try {
        const res = await fetch(pageUrl, {
          headers: {
            'User-Agent': userAgent,
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'en-US,en;q=0.9'
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) {
          lastError = new Error(`Pinterest HTTP ${res.status}`);
          continue;
        }
        const body = await res.text();
        if (/i\.pinimg\.com|v\.pinimg\.com|og:image|og:video/i.test(body)) {
          return body;
        }
        lastError = new Error('Pinterest: data media tidak tersedia');
      } catch (err) {
        lastError = new Error(`Gagal mengambil halaman Pinterest: ${err.message}`);
      }
    }
    throw lastError || new Error('Gagal mengambil halaman Pinterest');
  }

  /**
   * Ekstrak media dari HTML halaman pin.
   */
  static _pinterestParseHtml(html, pinId, pageUrl) {
    const ogImage = this._pinterestMeta(html, 'og:image');
    const ogVideo = this._pinterestMeta(html, 'og:video') || this._pinterestMeta(html, 'og:video:secure_url');
    const ogTitle = this._pinterestMeta(html, 'og:title');
    const ogDesc = this._pinterestMeta(html, 'og:description');

    const items = [];

    if (ogVideo) {
      items.push({ url: ogVideo, kind: 'video', mime: 'video/mp4', quality: 'source' });
    } else {
      const mp4Match = html.match(/https?:\/\/[^"'\s<>]+\.mp4[^"'\s<>]*/i);
      if (mp4Match) {
        items.push({ url: mp4Match[0], kind: 'video', mime: 'video/mp4', quality: 'source' });
      }
    }

    if (items.length === 0) {
      let imageUrl = ogImage;
      if (!imageUrl) {
        const imgMatch = html.match(/https?:\/\/i\.pinimg\.com\/[^"'\s<>]+\.(?:jpe?g|png|webp)/i);
        if (imgMatch) imageUrl = imgMatch[0];
      }
      if (imageUrl) {
        imageUrl = String(imageUrl).replace(/\/(236x|564x|736x|474x|136x136|60x60|170x)\//, '/originals/');
      }
      if (imageUrl && /i\.pinimg\.com/i.test(imageUrl)) {
        items.push({ url: imageUrl, kind: 'photo', mime: 'image/jpeg', thumb: imageUrl, quality: 'source' });
      }
    }

    if (items.length === 0) {
      throw new Error('Media Pinterest tidak ditemukan pada halaman pin');
    }

    return {
      success: true,
      platform: 'pinterest',
      engine: 'pinterest-ssr',
      type: items.length > 1 ? 'album' : items[0].kind,
      title: ogTitle || null,
      description: ogDesc || null,
      cover: items[0].kind === 'video' ? (ogImage || items[0].url) : items[0].url,
      items
    };
  }

  /**
   * Ambil content meta tag dari HTML.
   */
  static _pinterestMeta(html, property) {
    const m = html.match(new RegExp(`<meta[^>]*(?:property|name)=["']${property}["'][^>]*content=["']([^"']*)["']`, 'i'))
      || html.match(new RegExp(`<meta[^>]*content=["']([^"']*)["'][^>]*(?:property|name)=["']${property}["']`, 'i'));
    return m ? this._instagramEntity(m[1]) : null;
  }

  /**
   * Fallback Klickpin (endpoint terbaru + CSRF dari PHP).
   */
  static async _pinterestKlickpin(targetUrl) {
    let canonicalUrl = targetUrl;
    if (/pin\.it/i.test(targetUrl)) {
      try {
        const resolveRes = await fetch(targetUrl, { redirect: 'follow', headers: { 'User-Agent': DEFAULT_UA }, signal: AbortSignal.timeout(5000) });
        if (resolveRes.url) canonicalUrl = resolveRes.url;
      } catch {}
    }

    const csrfRes = await fetch('https://www.klickpin.com/get-csrf-token.php?t=' + Date.now(), {
      headers: { Accept: 'application/json', Referer: 'https://www.klickpin.com/' },
      signal: AbortSignal.timeout(5000)
    });
    const csrfJson = await csrfRes.json().catch(() => ({}));
    const csrfToken = csrfJson?.csrf_token || '';

    const body = new URLSearchParams();
    body.append('url', canonicalUrl);
    if (csrfToken) body.append('csrf_token', csrfToken);

    const postRes = await fetch('https://www.klickpin.com/en5/download', {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://www.klickpin.com/'
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000)
    });
    const resHtml = await postRes.text();

    const mediaUrl = (resHtml.match(/https?:\/\/v\.pinimg\.com\/[^"'\s<>]+\.mp4[^"'\s<>]*/i) || [])[0]
      || (resHtml.match(/https?:\/\/i\.pinimg\.com\/[^"'\s<>]+\.(?:jpe?g|png|webp)[^"'\s<>]*/i) || [])[0];

    if (!mediaUrl) throw new Error('Media Pinterest tidak ditemukan pada halaman downloader');

    const isVideo = /\.mp4(\?|$)/i.test(mediaUrl) || /v\.pinimg\.com/i.test(mediaUrl);
    return {
      success: true,
      platform: 'pinterest',
      engine: 'klickpin',
      type: isVideo ? 'video' : 'photo',
      items: [{ url: mediaUrl, kind: isVideo ? 'video' : 'photo' }]
    };
  }

  /**
   * Threads Downloader (SSR, reuse parser Instagram/Polaris)
   */
  static async threads(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') {
      throw new Error('URL Threads tidak valid');
    }

    const match = String(targetUrl).match(/threads\.(?:net|com)\/\@[^/]+\/post\/([A-Za-z0-9_-]+)/i);
    const code = match ? match[1] : String(targetUrl).trim();
    const cacheKey = `threads:${code}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    let html;
    try {
      html = await this._threadsFetchHtml(targetUrl.trim());
    } catch (err) {
      throw new Error(err.message || 'Gagal mengambil halaman Threads');
    }

    const media = this._instagramFindMedia(html, code);
    const items = [];

    if (media) {
      if (media.media_type === 8 && Array.isArray(media.carousel_media)) {
        for (const child of media.carousel_media) {
          const item = this._instagramItem(child);
          if (item) {
            items.push({
              ...item,
              shortcode: child.code || null,
              mediaId: child.pk ? String(child.pk) : null
            });
          }
        }
      } else {
        const item = this._instagramItem(media);
        if (item) {
          items.push({
            ...item,
            shortcode: media.code || code,
            mediaId: media.pk ? String(media.pk) : null
          });
        }
      }
    }

    if (items.length === 0) {
      const ogImage = this._pinterestMeta(html, 'og:image');
      if (ogImage) {
        items.push({ url: ogImage, kind: 'photo', mime: 'image/jpeg', thumb: ogImage, quality: 'og-preview' });
      }
    }

    if (items.length === 0) {
      throw new Error('Media Threads tidak ditemukan. Post mungkin privat, sudah dihapus, atau tidak berisi media.');
    }

    const { author, authorInfo } = media ? this._instagramAuthor(media) : { author: null, authorInfo: null };
    const caption = media ? this._instagramCaption(media) : null;
    const cover = media
      ? (this._instagramPickImage(media)?.url || items[0].thumb || items[0].url)
      : items[0].url;

    const result = {
      success: true,
      platform: 'threads',
      engine: 'threads-ssr',
      type: items.length > 1 ? 'album' : items[0].kind,
      shortcode: code,
      mediaId: media?.pk ? String(media.pk) : null,
      author,
      authorInfo,
      title: caption?.text ? caption.text.split('\n')[0].trim().slice(0, 300) || null : null,
      caption,
      cover,
      items
    };

    mediaCache.set(cacheKey, result, 300);
    return result;
  }

  static async _threadsFetchHtml(pageUrl) {
    const uas = [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    ];
    let lastError = null;
    for (const userAgent of uas) {
      try {
        const res = await fetch(pageUrl, {
          headers: {
            'User-Agent': userAgent,
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'en-US,en;q=0.9'
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(12000)
        });
        if (!res.ok) {
          lastError = new Error(`Threads HTTP ${res.status}`);
          continue;
        }
        const body = await res.text();
        if (/image_versions2|video_versions|og:image/i.test(body)) {
          return body;
        }
        lastError = new Error('Threads: data media tidak tersedia');
      } catch (err) {
        lastError = new Error(`Gagal mengambil halaman Threads: ${err.message}`);
      }
    }
    throw lastError || new Error('Gagal mengambil halaman Threads');
  }


  /**
   * TikTok Search (direct signed API + browser fallback)
   */
  static async tiktokSearch(query, options = {}) {
    if (!query || typeof query !== 'string' || !query.trim()) {
      throw new Error('Query pencarian TikTok wajib diisi');
    }
    const q = query.trim();
    const limit = Math.max(1, Number(options.limit) || 12);
    const timeout = Math.max(20, Number(options.timeout) || 60);

    // Jalur utama: signed API (abogus) tanpa browser.
    try {
      const { abogus, xbogus, getMsToken, getTtwid } = await import('abogus');
      const [msToken, ttwid] = await Promise.all([
        Promise.race([getMsToken(), new Promise((_, rej) => setTimeout(() => rej(new Error('msToken timeout')), 10000))]),
        Promise.race([getTtwid(), new Promise((_, rej) => setTimeout(() => rej(new Error('ttwid timeout')), 10000))])
      ]);

      const params = new URLSearchParams({
        aid: '1988',
        app_name: 'tiktok_web',
        device_platform: 'web_pc',
        keyword: q,
        count: String(limit),
        cursor: '0',
        web_search_code: 'tt_web_search_general',
        search_source: 'search_box',
        source: 'search'
      });
      const queryStr = params.toString();
      const aBogus = abogus(queryStr, '');
      const xBogus = xbogus({});
      params.set('a_bogus', aBogus);

      const url = `https://www.tiktok.com/api/search/general/full/?${params.toString()}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Referer': `https://www.tiktok.com/search?q=${encodeURIComponent(q)}`,
          'Cookie': `msToken=${msToken}; ttwid=${ttwid};`,
          'X-Bogus': xBogus
        },
        signal: AbortSignal.timeout(timeout * 1000)
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`TikTok API HTTP ${res.status}: ${text.slice(0,300)}`);
      let json;
      try { json = JSON.parse(text); } catch { throw new Error(`Non-JSON (${res.status}): ${text.slice(0,300)}`); }
      const raw = Array.isArray(json?.data) ? json.data : [];
      const seen = new Set();
      const items = [];
      for (const entry of raw) {
        if (entry && entry.isAd) continue;
        const mapped = this.mapItem(entry);
        if (!mapped || !mapped.video_id || seen.has(mapped.video_id)) continue;
        seen.add(mapped.video_id);
        items.push(mapped);
      }
      if (items.length > 0) {
        return {
          query: q,
          source: `https://www.tiktok.com/search?q=${encodeURIComponent(q)}`,
          scraped_at: new Date().toISOString(),
          count: items.length,
          results: items.slice(0, limit)
        };
      }
      throw new Error('Direct API returned no data');
    } catch (directErr) {
      throw new Error(`Direct failed: ${directErr?.message || directErr}`);
      // Fallback: browser scraper.
    }

    // Fallback browser scraper (existing)
    const pages = Math.max(1, Number(options.pages) || 2);
    const scriptPath = path.join(process.cwd(), 'scripts', 'scrape-tiktoksearch.cjs');
    if (!fs.existsSync(scriptPath)) {
      const rawUrl = 'https://github.com/XZEERH/KumpulanScraper/raw/refs/heads/main/scrape-tiktoksearch.js';
      const r = await fetch(rawUrl);
      if (!r.ok) throw new Error(`Gagal mengunduh scraper TikTok: HTTP ${r.status}`);
      let text = await r.text();
      fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
      fs.writeFileSync(scriptPath, text, 'utf8');
    }
    let stdout = '';
    let stderr = '';
    let exitCode = null;
    try {
      await new Promise((resolve, reject) => {
        const child = spawn('node', [scriptPath, q, '--json', '--limit', String(limit), '--pages', String(pages), '--timeout', String(timeout)], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', (d) => { stdout += d.toString(); });
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
          reject(new Error('TIMEOUT: ' + [stderr, stdout].filter(Boolean).join(' | ').slice(0, 3000)));
        }, (timeout * 2 + 120) * 1000);
        child.on('error', (err) => { clearTimeout(timer); reject(err); });
        child.on('close', (code) => { clearTimeout(timer); exitCode = code; resolve(); });
      });
    } catch (err) {
      const detail = [stderr, stdout, err?.message].filter(Boolean).join(' | ').slice(0, 3000);
      throw new Error(`TikTok search gagal: ${detail}`);
    }
    if (exitCode !== 0 && !stdout.trim()) {
      throw new Error(`TikTok search gagal (exit ${exitCode}): ${stderr.slice(0, 3000)}`);
    }
    const trimmed = stdout.trim();
    if (!trimmed) {
      throw new Error(`TikTok search tidak mengembalikan data. ${stderr.slice(0, 500)}`);
    }
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const m = trimmed.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('Output TikTok search bukan JSON valid');
      parsed = JSON.parse(m[0]);
    }
    return parsed;
  }



  /**
   * Helper penanganan video YouTube dengan batasan usia (Age-Restricted / 18+)
   */
  static async handleYouTubeAgeRestricted(targetUrl) {
    let meta = null;
    try {
      const oembedRes = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(targetUrl)}`, {
        headers: { 'User-Agent': DEFAULT_UA },
        signal: AbortSignal.timeout(4000)
      });
      const oembed = await oembedRes.json();
      if (oembed && oembed.title) {
        meta = {
          title: oembed.title,
          author: oembed.author_name || '',
          thumbnail: oembed.thumbnail_url || '',
          provider: 'YouTube'
        };
      }
    } catch {}

    const ageErr = new Error(
      'Video YouTube ini dibatasi usia (Age-Restricted / 18+) oleh pihak YouTube. Server tidak dapat mengunduh video ini tanpa autentikasi akun Google terverifikasi usia (cookies).'
    );
    ageErr.code = 'YOUTUBE_AGE_RESTRICTED';
    if (meta) ageErr.details = meta;
    throw ageErr;
  }

  /**
   * 6. YouTube Downloader (Primary: SaveTube VIP AES-128-CBC -> Fallback 1: YTUltra -> Fallback 2: yt-dlp)
   */
  static async youtube(targetUrl, options = {}) {
    if (!targetUrl) throw new Error('URL YouTube tidak valid');
    const qKey = options.quality || 'auto';
    const tKey = options.downloadType || 'all';
    const cacheKey = `yt:${targetUrl.trim()}:${qKey}:${tKey}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    const errors = [];

    // Engine 1: SaveTube VIP (AES-128 Decrypt)
    try {
      const cdnRes = await this.fetchJson('https://media.savetube.vip/api/random-cdn', { timeoutMs: 5000 });
      const cdn = cdnRes.cdn;
      if (!cdn) throw new Error('CDN SaveTube tidak ditemukan');

      const infoRes = await fetch(`https://${cdn}/v2/info`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': DEFAULT_UA,
          Origin: 'https://yt-mp4.net',
          Referer: 'https://yt-mp4.net/'
        },
        body: JSON.stringify({ url: targetUrl })
      });
      const infoJson = await infoRes.json();
      if (!infoJson.status || !infoJson.data) {
        throw new Error(infoJson.message || 'Gagal mengambil data video dari SaveTube');
      }

      const rawBuffer = Buffer.from(infoJson.data, 'base64');
      const iv = rawBuffer.subarray(0, 16);
      const cipherText = rawBuffer.subarray(16);

      if (!/^[0-9a-fA-F]{32}$/.test(seedHex)) throw new Error('DOWNLOADER_SEED_HEX is not configured in .env');
      const decipher = crypto.createDecipheriv('aes-128-cbc', keyBytes, iv);
      let decrypted = decipher.update(cipherText, null, 'utf8');
      decrypted += decipher.final('utf8');

      const videoData = JSON.parse(decrypted);

      const getDownloadUrl = async (downloadType, quality, directUrl) => {
        if (directUrl && downloadType === 'video') {
          return `${directUrl}&title=${encodeURIComponent(videoData.titleSlug || 'video')}-ytmp4.savetube.vip`;
        }
        try {
          const res = await fetch(`https://${cdn}/download`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': DEFAULT_UA,
              Origin: 'https://yt-mp4.net',
              Referer: 'https://yt-mp4.net/'
            },
            body: JSON.stringify({
              downloadType: downloadType === 'audio' || String(quality) === '128' ? 'audio' : 'video',
              quality: String(quality),
              key: videoData.key
            })
          });
          const json = await res.json();
          return json.data?.downloadUrl || null;
        } catch {
          return null;
        }
      };

      const seenVideoQualities = new Set();
      const videoDownloads = [];

      for (const v of videoData.video_formats || []) {
        const qKey = v.quality || v.height;
        if (seenVideoQualities.has(qKey)) continue;
        seenVideoQualities.add(qKey);

        const downloadUrl = await getDownloadUrl('video', qKey, v.url);
        if (downloadUrl) {
          videoDownloads.push({
            quality: `${qKey}p`,
            resolution: `${v.width || qKey}x${v.height || qKey}`,
            label: v.label || `${qKey}p`,
            url: downloadUrl,
            kind: 'video'
          });
        }
      }

      videoDownloads.sort((a, b) => parseInt(b.quality) - parseInt(a.quality));

      const audioDownloads = [];
      for (const a of videoData.audio_formats || []) {
        const downloadUrl = await getDownloadUrl('audio', a.quality, a.url);
        if (downloadUrl) {
          audioDownloads.push({
            quality: `${a.quality}kbps`,
            label: a.label || `${a.quality}kbps`,
            url: downloadUrl,
            kind: 'audio'
          });
        }
      }

      const items = [...videoDownloads, ...audioDownloads];
      if (items.length > 0) {
        const result = {
          success: true,
          platform: 'youtube',
          engine: 'savetube',
          id: videoData.id,
          title: videoData.title,
          duration: videoData.durationLabel,
          cover: videoData.thumbnail,
          items: items,
          videos: videoDownloads,
          audios: audioDownloads
        };
        mediaCache.set(cacheKey, result, 900);
        return result;
      }
      errors.push('SaveTube: Tidak ada format media yang berhasil diekstrak');
    } catch (err) {
      errors.push(`SaveTube: ${err.message}`);
      if (/confirm your age|inappropriate for some users|sign in to confirm|age-restricted/i.test(err.message)) {
        await this.handleYouTubeAgeRestricted(targetUrl);
      }
    }

    // Engine 2: YTUltra Fallback with 5023 Polling
    try {
      const jantung = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        Origin: 'https://ytultra.com',
        Referer: 'https://ytultra.com/'
      };

      let res = await fetch('https://api.ytultra.com/ikool/youtube/download', {
        method: 'POST',
        headers: jantung,
        body: JSON.stringify({ url: targetUrl })
      });
      let data = await res.json();

      // Retry up to 2 times if YTUltra is actively processing the video
      let retries = 0;
      while (data?.code === '5023' && retries < 2) {
        retries++;
        await new Promise(r => setTimeout(r, 2500));
        res = await fetch('https://api.ytultra.com/ikool/youtube/download', {
          method: 'POST',
          headers: jantung,
          body: JSON.stringify({ url: targetUrl })
        });
        data = await res.json();
      }

      if (data?.code !== '0000' || !data?.data) {
        throw new Error(data?.msg || 'Gagal mengambil data dari server YTUltra');
      }

      const info = data.data;
      const rawMedias = info.medias || [];

      let rawDur = Number(info.duration || 0);
      if (!rawDur && rawMedias.length > 0) {
        const durMatch = JSON.stringify(rawMedias).match(/[?&]dur=([\d.]+)/);
        if (durMatch) rawDur = Math.round(parseFloat(durMatch[1]));
      }

      let videoTitle = info.title;
      if (!videoTitle) {
        try {
          const oembedRes = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(targetUrl)}`, { headers: jantung });
          const oembed = await oembedRes.json();
          if (oembed?.title) videoTitle = oembed.title;
        } catch {}
      }

      const seenMedia = new Set();
      const mediaList = [];
      const videoList = [];
      const audioList = [];

      rawMedias.forEach(m => {
        if (!m.url) return;
        const rawFmt = m.format || '';
        const isAudio = rawFmt.includes('.m4a') || rawFmt.includes('.mp3') || m.url.includes('mime=audio');
        const ext = rawFmt.match(/\[\.([a-z0-9]+)\]/i)?.[1] || (isAudio ? 'm4a' : 'mp4');

        let size = rawFmt.match(/\(([\d.]+\s*[A-Za-z]+)\)/)?.[1];
        if (!size) {
          const clen = m.fileSize || m.url.match(/[?&]clen=(\d+)/)?.[1];
          size = clen ? `${(Number(clen) / 1048576).toFixed(2)} MB` : 'Unknown';
        }

        const resLabel = rawFmt.split(/[\(\[]/)[0].trim();
        const quality = isAudio ? '128kbps' : (resLabel || '360p');
        const uniqueKey = `${isAudio ? 'Audio' : 'Video'}_${quality}_${ext}`;

        if (!seenMedia.has(uniqueKey)) {
          seenMedia.add(uniqueKey);
          const itemObj = {
            kind: isAudio ? 'audio' : 'video',
            quality: quality,
            ext: ext,
            size: size,
            url: m.url
          };
          mediaList.push(itemObj);
          if (isAudio) audioList.push(itemObj);
          else videoList.push(itemObj);
        }
      });

      const formatTime = (s) => {
        const sec = Math.round(Number(s));
        if (!sec || isNaN(sec)) return '0:00';
        return `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;
      };

      if (mediaList.length > 0) {
        const result = {
          success: true,
          platform: 'youtube',
          engine: 'ytultra',
          title: videoTitle || 'YouTube Video',
          cover: info.imageUrl || '',
          duration: formatTime(rawDur),
          durationSec: rawDur,
          items: mediaList,
          videos: videoList,
          audios: audioList
        };
        mediaCache.set(cacheKey, result, 900);
        return result;
      }
      errors.push('YTUltra: Tidak ada file media yang ditemukan');
    } catch (err) {
      errors.push(`YTUltra: ${err.message}`);
    }

    // Engine 3: Native yt-dlp CLI Fallback
    try {
      const { stdout } = await execFileAsync('yt-dlp', [
        '--dump-single-json',
        '--no-playlist',
        '--no-warnings',
        targetUrl
      ], { timeout: 25000, maxBuffer: 10 * 1024 * 1024 });

      const ytdl = JSON.parse(stdout);
      if (ytdl && (ytdl.formats || ytdl.url)) {
        const videoDownloads = [];
        const audioDownloads = [];
        const seenFmt = new Set();

        const allFormats = ytdl.formats || [{ url: ytdl.url, ext: ytdl.ext, height: ytdl.height }];
        for (const fmt of allFormats) {
          if (!fmt.url) continue;
          const isAudioOnly = fmt.vcodec === 'none' && fmt.acodec && fmt.acodec !== 'none';
          const isVideo = fmt.height || fmt.vcodec !== 'none';

          if (isAudioOnly) {
            const abr = Math.round(fmt.abr || 128);
            const key = `audio_${abr}k_${fmt.ext || 'm4a'}`;
            if (!seenFmt.has(key)) {
              seenFmt.add(key);
              audioDownloads.push({
                kind: 'audio',
                quality: `${abr}kbps`,
                ext: fmt.ext || 'm4a',
                size: fmt.filesize ? `${(fmt.filesize / 1048576).toFixed(2)} MB` : 'Unknown',
                url: fmt.url
              });
            }
          } else if (isVideo && fmt.height) {
            const key = `video_${fmt.height}p_${fmt.ext || 'mp4'}`;
            if (!seenFmt.has(key)) {
              seenFmt.add(key);
              videoDownloads.push({
                kind: 'video',
                quality: `${fmt.height}p`,
                resolution: `${fmt.width || fmt.height}x${fmt.height}`,
                ext: fmt.ext || 'mp4',
                size: fmt.filesize ? `${(fmt.filesize / 1048576).toFixed(2)} MB` : 'Unknown',
                url: fmt.url
              });
            }
          }
        }

        videoDownloads.sort((a, b) => parseInt(b.quality) - parseInt(a.quality));
        const items = [...videoDownloads, ...audioDownloads];

        if (items.length > 0) {
          const sec = Math.round(Number(ytdl.duration || 0));
          const durStr = `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;
          const result = {
            success: true,
            platform: 'youtube',
            engine: 'yt-dlp',
            id: ytdl.id,
            title: ytdl.title || 'YouTube Video',
            cover: ytdl.thumbnail || '',
            duration: durStr,
            durationSec: sec,
            items: items,
            videos: videoDownloads,
            audios: audioDownloads
          };
          mediaCache.set(cacheKey, result, 900);
          return result;
        }
      }
      errors.push('yt-dlp: Tidak ada format media yang dapat diunduh');
    } catch (err) {
      errors.push(`yt-dlp: ${err.message}`);
    }

    // Periksa apakah kegagalan disebabkan oleh batasan usia (Age Restriction / 18+)
    const isAgeRestricted = errors.some(e =>
      /confirm your age|inappropriate for some users|sign in to confirm|age-restricted|login required/i.test(e)
    );

    if (isAgeRestricted) {
      await this.handleYouTubeAgeRestricted(targetUrl);
    }

    const finalErr = new Error(`Gagal mengunduh YouTube: ${errors.join(' | ')}`);
    finalErr.code = 'YOUTUBE_DOWNLOAD_FAILED';
    throw finalErr;
  }

  /**
   * 7. BK / Video Embed Downloader (xpvid, vdy, vidovr, etc. with /(e|d)/{id})
   */
  static async bk(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') {
      throw new Error("Parameter 'url' wajib disertakan.");
    }

    const raw = targetUrl.trim();
    const match = raw.match(/https?:\/\/([^/]+)\/([ed])\/([^/?#\s]+)/i);
    if (!match) {
      throw new Error('Link tidak valid. Pola URL embed harus https://<host>/e/<id> atau /d/<id> (contoh: https://xpvid.cc/e/xxx atau https://vdy.to/e/xxx)');
    }

    const domain = match[1].toLowerCase();
    const pathType = match[2];
    const id = match[3];

    // Helper sanitasi URL
    const sanitizeUrl = (str) => {
      let s = (str || '').trim();
      s = s.replace(/&amp;/g, '&');
      s = s.replace(/ /g, '%20');
      return s;
    };

    const xpvidUA = DEFAULT_UA;

    // Langkah 1: GET Halaman Embed -> ekstrak iframeId & embedToken
    const pageUrl = `https://${domain}/${pathType}/${id}`;
    let h1 = '';
    let embedTitle = '';
    try {
      const r1 = await fetch(pageUrl, {
        headers: {
          'User-Agent': xpvidUA,
          Referer: `https://${domain}/`
        },
        signal: AbortSignal.timeout(12000)
      });
      if (!r1.ok) {
        throw new Error(`HTTP ${r1.status}: ${r1.statusText}`);
      }
      h1 = await r1.text();
    } catch (err) {
      const msg = err.message || '';
      const isBlocked = /certificate|tls:|ssl|blocked/i.test(msg);
      throw new Error(`Gagal membuka halaman video embed: ${msg}${isBlocked ? ' (kemungkinan domain diblokir provider/Internet Positif)' : ''}`);
    }

    let iframeId = h1.match(/var iframeId = '([^']+)'/)?.[1];
    let embedToken = h1.match(/var embedToken = '([^']+)'/)?.[1];
    embedTitle = h1.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || '';

    // Fallback langkah-1 (varian vidovr/jwplyr dll)
    if (!iframeId || !embedToken) {
      const mSrc = h1.match(/\/ip129jk\?id=([^&'"]+)&t=([^'"]+)/);
      if (mSrc) {
        iframeId = mSrc[1];
        embedToken = mSrc[2];
      }
    }

    if (!iframeId || !embedToken) {
      throw new Error('Pola situs berubah (token iframe tidak ditemukan). Kemungkinan video telah dihapus atau format embed tidak didukung.');
    }

    // Langkah 2: GET Endpoint iframe -> ekstrak playerPath
    const iframeUrl = `https://${domain}/ip129jk?id=${iframeId}&t=${embedToken}`;
    let h2 = '';
    try {
      const r2 = await fetch(iframeUrl, {
        headers: {
          'User-Agent': xpvidUA,
          Referer: pageUrl,
          'Sec-Fetch-Dest': 'iframe',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'same-origin'
        },
        signal: AbortSignal.timeout(12000)
      });
      if (!r2.ok) {
        throw new Error(`HTTP ${r2.status}: ${r2.statusText}`);
      }
      h2 = await r2.text();
    } catch (err) {
      throw new Error(`Gagal membuka player iframe: ${err.message}`);
    }

    let playerPath = h2.match(/const playerPath\s*=\s*"([^"]+)"/)?.[1];
    if (!playerPath) {
      throw new Error('Pola situs berubah (playerPath tidak ditemukan pada respons iframe).');
    }
    playerPath = playerPath.replace(/\\u0026/g, '&');

    // Langkah 3: GET playerPath -> ekstrak video URL & title
    let videoUrl = '';
    let title = '';

    try {
      const r3 = await fetch(playerPath, {
        headers: {
          'User-Agent': xpvidUA,
          Referer: `https://${domain}/`
        },
        signal: AbortSignal.timeout(12000)
      });

      const ct = (r3.headers.get('content-type') || '').toLowerCase();
      if (ct.startsWith('video/')) {
        // Fallback vidovr: playerPath itu sendiri adalah direct video URL
        videoUrl = playerPath;
      } else {
        const h3 = await r3.text();
        videoUrl = h3.match(/<source src="(https:\/\/[^"]+)"/)?.[1] || '';
        title = h3.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || '';
      }
    } catch (err) {
      throw new Error(`Gagal membaca sumber video: ${err.message}`);
    }

    if (!videoUrl) {
      throw new Error('URL video tidak ditemukan (kemungkinan video telah dihapus atau bersifat privat).');
    }

    title = title || embedTitle || id;
    videoUrl = sanitizeUrl(videoUrl);

    // Fallback CDN overfetch.video (mp4-05 sering mati / offline)
    if (videoUrl.includes('mp4-05.overfetch.video')) {
      const cdnList = ['mp4-01', 'mp4-02', 'mp4-03', 'mp4-04', 'meiva'];
      for (const cdn of cdnList) {
        const altUrl = videoUrl.replace('mp4-05.overfetch.video', `${cdn}.overfetch.video`);
        try {
          const testRes = await fetch(altUrl, {
            method: 'HEAD',
            headers: {
              'User-Agent': xpvidUA,
              Referer: `https://${domain}/`
            },
            signal: AbortSignal.timeout(3000)
          });
          if (testRes.ok) {
            videoUrl = altUrl;
            break;
          }
        } catch {}
      }
    }

    const isHls = videoUrl.toLowerCase().includes('.m3u8');

    return {
      success: true,
      platform: 'bk',
      id: id,
      title: title,
      domain: domain,
      videoUrl: videoUrl,
      isHls: isHls,
      referer: `https://${domain}/`,
      items: [
        {
          url: videoUrl,
          kind: 'video',
          type: isHls ? 'hls' : 'mp4',
          quality: 'HD',
          referer: `https://${domain}/`
        }
      ]
    };
  }

  /**
   * 9. Spotify Downloader
   */
  static async spotify(targetUrl) {
    return await SpotifyService.download(targetUrl);
  }

  /**
   * 10. Stock Photo Downloader (Shutterstock, Getty, iStock)
   */
  static async stock(targetUrl, toolType) {
    return await StockService.download(targetUrl, toolType);
  }

  /**
   * Universal Auto-Detector
   */
  static async autoDetect(targetUrl) {
    const url = targetUrl.toLowerCase();
    if (/youtube\.com|youtu\.be/.test(url)) {
      return await this.youtube(targetUrl);
    }
    if (/spotify\.com/.test(url)) {
      return await this.spotify(targetUrl);
    }
    if (/shutterstock\.com|gettyimages\.com|istockphoto\.com/.test(url)) {
      return await this.stock(targetUrl);
    }
    if (/tiktok\.com|vm\.tiktok|vt\.tiktok/.test(url)) {
      return await this.tiktok(targetUrl);
    }
    if (/instagram\.com/.test(url)) {
      return await this.instagram(targetUrl);
    }
    if (/facebook\.com|fb\.watch/.test(url)) {
      return await this.facebook(targetUrl);
    }
    if (/x\.com|twitter\.com/.test(url)) {
      return await this.twitter(targetUrl);
    }
    if (/pinterest\.com|pin\.it/.test(url)) {
      return await this.pinterest(targetUrl);
    }
    if (/https?:\/\/[^/]+\/([ed])\/[^/?#\s]+/i.test(targetUrl)) {
      return await this.bk(targetUrl);
    }
    throw new Error('Platform tidak didukung oleh downloader otomatis. Gunakan YouTube, Spotify, Shutterstock, Getty, iStock, TikTok, Instagram, Facebook, Twitter, Pinterest, atau BK (xpvid/vdy).');
  }
}
