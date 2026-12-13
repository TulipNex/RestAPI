/**
 * TikTok Viewer Service — tik.ninja (anonymous profile viewer)
 *
 * tik.ninja memakai API terproteksi:
 *   POST https://tik.ninja/api.php
 *   header : X-Api-Token, X-JS-Token, X-JS-Bucket, X-Client-Build
 *   body   : { action, ...params, hp:'', js_token, js_bucket, __client_build }
 *   respons: envelope terenkripsi { _t:'p', _i:'iv', _d:'ciphertext' } (AES-256-CBC)
 *
 * TOKEN + JS_CHALLENGE_SEED di-render per sesi (cookie PHPSESSID), jadi sesi
 * di-cache sebentar dan di-refresh sekali bila upstream membalas 403.
 */

import crypto from 'node:crypto';
import { tiktokViewerCache } from '../utils/quickCache.js';

const BASE = 'https://tik.ninja';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CLIENT_BUILD = 'js-token-body-v3';
const SESSION_TTL_MS = 10 * 60 * 1000; // 10 menit
const API_TIMEOUT_MS = 15000;

let session = null; // { token, seed, cookie, ts }

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function decryptEnvelope(payload, seed, token) {
  if (!payload || payload._t !== 'p' || !payload._i || !payload._d) return payload;

  const key = crypto.createHash('sha256').update(`${seed}:${token}:response:tik.ninja`).digest();
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, Buffer.from(payload._i, 'base64'));
  const json = Buffer.concat([
    decipher.update(Buffer.from(payload._d, 'base64')),
    decipher.final()
  ]).toString('utf8');

  return JSON.parse(json);
}

function httpError(message, code = 'TIKTOK_VIEWER_FAILED') {
  const err = new Error(message);
  err.code = code;
  return err;
}

export class TiktokViewerService {
  /** Ambil token + seed + cookie PHPSESSID dari halaman utama tik.ninja. */
  static async openSession(force = false) {
    if (!force && session && Date.now() - session.ts < SESSION_TTL_MS) {
      return session;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    try {
      const res = await fetch(`${BASE}/`, {
        headers: { 'User-Agent': DEFAULT_UA, Accept: 'text/html,application/xhtml+xml' },
        signal: controller.signal
      });
      if (!res.ok) {
        throw httpError(`Tik.ninja tidak dapat diakses (HTTP ${res.status}).`, 'UPSTREAM_UNAVAILABLE');
      }

      const html = await res.text();
      const token = html.match(/const TOKEN\s*=\s*"([a-f0-9]{32,})"/i)?.[1];
      const seed = html.match(/const JS_CHALLENGE_SEED\s*=\s*"([a-f0-9]{32,})"/i)?.[1];
      if (!token || !seed) {
        throw httpError('Struktur halaman tik.ninja berubah (konstanta API tidak ditemukan).', 'UPSTREAM_CHANGED');
      }

      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      const cookie = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');

      session = { token, seed, cookie, ts: Date.now() };
      return session;
    } finally {
      clearTimeout(timer);
    }
  }

  static buildHeaders(current, action) {
    const bucket = Math.floor(Date.now() / 30000);
    const jsToken = sha256Hex(`${current.seed}:${current.token}:${bucket}:${action}:tik.ninja`);

    return {
      bucket,
      jsToken,
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Token': current.token,
        'X-JS-Token': jsToken,
        'X-JS-Bucket': String(bucket),
        'X-Client-Build': CLIENT_BUILD,
        'User-Agent': DEFAULT_UA,
        Origin: BASE,
        Referer: `${BASE}/`,
        'Accept-Language': 'en-US,en;q=0.9',
        ...(current.cookie ? { Cookie: current.cookie } : {})
      }
    };
  }

  /** Panggil action JSON (bukan download) dan kembalikan `data` yang sudah didekripsi. */
  static async callApi(action, params = {}, attempt = 0) {
    const current = await this.openSession();
    const { bucket, jsToken, headers } = this.buildHeaders(current, action);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    let res;
    let text;

    try {
      res = await fetch(`${BASE}/api.php`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          ...params,
          action,
          hp: '',
          js_token: jsToken,
          js_bucket: String(bucket),
          __client_build: CLIENT_BUILD
        })
      });
      text = await res.text();
    } catch (err) {
      if (err.name === 'AbortError') {
        throw httpError('Tik.ninja timeout. Coba lagi.', 'UPSTREAM_TIMEOUT');
      }
      throw httpError(`Gagal menghubungi tik.ninja: ${err.message}`, 'UPSTREAM_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
    }

    // 403 "Forbidden" muncul saat token/sesi dianggap basi atau saat upstream
    // TikTok sementara memblokir; refresh sesi dan coba ulang dengan jeda.
    if ((res.status === 403 || res.status === 429) && attempt < 2) {
      session = null;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      return this.callApi(action, params, attempt + 1);
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw httpError(`Respons tik.ninja bukan JSON (HTTP ${res.status}).`, 'UPSTREAM_BAD_RESPONSE');
    }

    payload = decryptEnvelope(payload, current.seed, current.token);

    if (!res.ok) {
      throw httpError(
        payload?.error || `Tik.ninja membalas HTTP ${res.status}.`,
        res.status === 404 ? 'TIKTOK_NOT_FOUND' : 'TIKTOK_VIEWER_FAILED'
      );
    }
    if (payload?.error) {
      throw httpError(payload.error, payload.error.toLowerCase().includes('not found') ? 'TIKTOK_NOT_FOUND' : 'TIKTOK_VIEWER_FAILED');
    }

    return payload?.data ?? payload;
  }

  /** Stream file (action=download). Dipakai endpoint proxy unduhan. */
  static async streamDownload(token, filename = 'tiktok.mp4') {
    const current = await this.openSession();
    const { bucket, jsToken, headers } = this.buildHeaders(current, 'download');

    const res = await fetch(`${BASE}/api.php`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'download',
        token,
        filename,
        hp: '',
        js_token: jsToken,
        js_bucket: String(bucket),
        __client_build: CLIENT_BUILD
      })
    });

    if (!res.ok) {
      let message = `Unduhan gagal (HTTP ${res.status}).`;
      try {
        const parsed = decryptEnvelope(await res.json(), current.seed, current.token);
        if (parsed?.error) message = parsed.error;
      } catch { /* biarkan pesan default */ }
      throw httpError(message, res.status === 403 ? 'UPSTREAM_FORBIDDEN' : 'DOWNLOAD_FAILED');
    }

    return res;
  }

  /** Normalisasi query: @handle, username, profile URL, atau post URL/ID. */
  static parseQuery(raw) {
    const input = String(raw || '').trim();
    if (!input) return { kind: 'empty', value: '' };

    const postMatch = input.match(/tiktok\.com\/@[^/]+\/(?:video|photo)\/(\d+)/i);
    if (postMatch) return { kind: 'post', value: postMatch[1], url: input };

    if (/^https?:\/\/(?:vm|vt)\.tiktok\.com\//i.test(input) || /^https?:\/\/(?:www\.)?tiktok\.com\/t\//i.test(input)) {
      return { kind: 'post', value: input, url: input };
    }

    if (/^\d{15,25}$/.test(input)) return { kind: 'post', value: input, url: input };

    const profileMatch = input.match(/tiktok\.com\/@([\w.]+)/i);
    if (profileMatch) return { kind: 'profile', value: profileMatch[1].toLowerCase() };

    return { kind: 'profile', value: input.replace(/^@+/, '').toLowerCase() };
  }

  static normalizeProfile(user = {}, stats = {}) {
    return {
      id: user.id || '',
      unique_id: user.uniqueId || '',
      nickname: user.nickname || '',
      signature: user.signature || '',
      verified: !!user.verified,
      private_account: !!user.privateAccount,
      create_time: user.createTime || 0,
      region: user.region || '',
      avatar: {
        thumb: user.avatarThumb || '',
        medium: user.avatarMedium || '',
        large: user.avatarLarger || ''
      },
      stats: {
        followers: Number(stats.followerCount || 0),
        following: Number(stats.followingCount || 0),
        hearts: Number(stats.heartCount || stats.heart || 0),
        videos: Number(stats.videoCount || 0),
        likes_given: Number(stats.diggCount || 0)
      }
    };
  }

  static normalizeVideo(v = {}) {
    return {
      id: v.video_id || v.aweme_id || '',
      aweme_id: v.aweme_id || '',
      title: v.title || (Array.isArray(v.content_desc) ? v.content_desc.join(' ') : '') || '',
      cover: v.cover || v.origin_cover || '',
      duration: Number(v.duration || 0),
      region: v.region || '',
      create_time: Number(v.create_time || 0),
      video_url: v.play || '',
      watermark_url: v.wmplay || '',
      music_url: v.music || '',
      is_photo: Array.isArray(v.images) && v.images.length > 0,
      images: Array.isArray(v.images) ? v.images.slice(0, 20) : [],
      stats: {
        plays: Number(v.play_count || 0),
        likes: Number(v.digg_count || 0),
        comments: Number(v.comment_count || 0),
        shares: Number(v.share_count || 0),
        saves: Number(v.collect_count || 0),
        downloads: Number(v.download_count || 0)
      },
      author: v.author
        ? {
            id: v.author.id || '',
            unique_id: v.author.unique_id || '',
            nickname: v.author.nickname || '',
            avatar: v.author.avatar || ''
          }
        : undefined,
      download_token: v._play_token || '',
      audio_token: v._music_token || ''
    };
  }

  static clampCount(value, fallback = 12, max = 30) {
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(n, 1), max);
  }

  /**
   * Ambil profil + konten.
   * @param {string} rawQuery username / @handle / URL / post id
   * @param {{ type?: string, cursor?: string, count?: number|string }} opts
   */
  static async browse(rawQuery, opts = {}) {
    const type = String(opts.type || 'profile').toLowerCase();
    const count = this.clampCount(opts.count);
    const cursor = String(opts.cursor || '0');
    const parsed = this.parseQuery(rawQuery);

    if (parsed.kind === 'empty') {
      throw httpError("Parameter 'q' (username atau URL TikTok) wajib disertakan.", 'MISSING_PARAM');
    }
    if (parsed.kind === 'post' && (type === 'profile' || type === 'posts' || type === 'post')) {
      return { type: 'post', ...(await this.postDetail(parsed.value)) };
    }

    const cacheKey = `tikview:${parsed.value}:${type}:${cursor}:${count}`;
    const cached = tiktokViewerCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    const userPayload = await this.callApi('get_user', { unique_id: parsed.value });
    const user = userPayload?.user;
    if (!user) throw httpError('Akun TikTok tidak ditemukan atau privat.', 'TIKTOK_NOT_FOUND');

    const profile = this.normalizeProfile(user, userPayload.stats);

    let result;
    if (type === 'stories') {
      const data = await this.callApi('get_stories', { unique_id: user.uniqueId || parsed.value });
      const videos = (data?.videos || []).map((v) => this.normalizeVideo(v));
      result = { type, profile, count: videos.length, videos, cursor: String(data?.cursor || '0'), hasMore: !!data?.hasMore };
    } else if (type === 'reposts') {
      const data = await this.callApi('get_reposts', { unique_id: user.uniqueId || parsed.value, cursor, count });
      const videos = (data?.videos || []).map((v) => this.normalizeVideo(v));
      result = { type, profile, count: videos.length, videos, cursor: String(data?.cursor || '0'), hasMore: !!data?.hasMore };
    } else if (type === 'posts' || type === 'profile') {
      const data = await this.callApi('get_posts', { user_id: user.id, cursor, count });
      const videos = (data?.videos || []).map((v) => this.normalizeVideo(v));
      result = { type: 'profile', profile, count: videos.length, videos, cursor: String(data?.cursor || '0'), hasMore: !!data?.hasMore };
    } else {
      throw httpError("Parameter 'type' harus salah satu: profile, posts, stories, reposts.", 'INVALID_PARAM');
    }

    const response = { success: true, source: 'tik.ninja', ...result };
    tiktokViewerCache.set(cacheKey, response, 180); // 3 menit
    return response;
  }

  static async postDetail(input) {
    const parsed = this.parseQuery(input);
    const ref = parsed.kind === 'post' ? (parsed.url || parsed.value) : String(input).trim();

    const data = await this.callApi('get_post', { url_or_id: ref });
    if (!data || (!data.video_id && !data.aweme_id)) {
      throw httpError('Post TikTok tidak ditemukan.', 'TIKTOK_NOT_FOUND');
    }

    return {
      success: true,
      source: 'tik.ninja',
      type: 'post',
      post: this.normalizeVideo(data)
    };
  }
}
