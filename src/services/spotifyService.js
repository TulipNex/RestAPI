/**
 * Spotify Service — Search & Downloader
 * Search: Spotify Partner Pathfinder GraphQL API
 * Metadata: Spotify Embed Page / oEmbed
 * Audio Engine: High-Quality Audio Matcher (SaveTube VIP / YTUltra) + Official Spotify CDN Preview Fallback
 * Cache: In-Memory QuickCache
 */

import { mediaCache } from '../utils/quickCache.js';

const SPOTIFY_SEARCH_HASH = 'eff59fa0a3d026b88b56fddbcf4bdfa16a186b8175a5c1a358c072e053c2e5b0';
const SPOTIFY_PARTNER_URL = 'https://api-partner.spotify.com/pathfinder/v2/query';
const SPOTIFY_ID_REGEX = /track\/([a-zA-Z0-9]+)/;
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

let tokenCache = {
  value: null,
  expiresAt: 0
};

export class SpotifyService {
  /**
   * Ekstrak Track ID dari berbagai format URL Spotify
   */
  static async extractId(urlOrId) {
    if (!urlOrId || typeof urlOrId !== 'string') return null;
    let trimmed = urlOrId.trim();

    // Handle spotify.link shortlinks
    if (trimmed.includes('spotify.link')) {
      try {
        const headRes = await fetch(trimmed, {
          redirect: 'follow',
          signal: AbortSignal.timeout(4000),
          headers: { 'User-Agent': DEFAULT_UA }
        });
        if (headRes.url) {
          trimmed = headRes.url;
        }
      } catch {
        // jika gagal resolve shortlink, lanjut regex
      }
    }

    const match = trimmed.match(SPOTIFY_ID_REGEX);
    if (match) return match[1];

    const parts = trimmed.split('?')[0].split('/');
    const last = parts[parts.length - 1];
    if (/^[a-zA-Z0-9]{15,30}$/.test(last)) {
      return last;
    }
    return null;
  }

  /**
   * Mengambil Guest Access Token dari Spotify Web Embed (Cache 30 Menit)
   */
  static async getEmbedToken() {
    const now = Date.now();
    if (tokenCache.value && now < tokenCache.expiresAt) {
      return tokenCache.value;
    }

    const res = await fetch('https://open.spotify.com/embed/track/4VTX2s5N7KrQYL7iAHhdyt', {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Accept': 'text/html'
      },
      signal: AbortSignal.timeout(5000)
    });

    if (!res.ok) {
      throw new Error(`Gagal mengambil Spotify embed token: HTTP ${res.status}`);
    }

    const html = await res.text();
    const tokenMatch = html.match(/"accessToken":"([^"]+)"/);
    if (!tokenMatch) {
      throw new Error('Spotify accessToken tidak ditemukan di halaman embed');
    }

    const token = tokenMatch[1];
    tokenCache = {
      value: token,
      expiresAt: now + 30 * 60 * 1000 // 30 menit
    };
    return token;
  }

  /**
   * Format Milidetik ke Menit:Detik (e.g. 3:45)
   */
  static formatDuration(ms) {
    if (!ms || ms < 0) return '0:00';
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  /**
   * Mengambil metadata track dari Spotify Embed & oEmbed
   */
  static async getTrackMetadata(trackId) {
    // 1. Coba ambil dari halaman Embed (__NEXT_DATA__)
    try {
      const res = await fetch(`https://open.spotify.com/embed/track/${trackId}`, {
        headers: {
          'User-Agent': DEFAULT_UA,
          'Accept': 'text/html'
        },
        signal: AbortSignal.timeout(6000)
      });
      if (res.ok) {
        const html = await res.text();
        const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
        if (match) {
          const parsed = JSON.parse(match[1]);
          const entity = parsed.props?.pageProps?.state?.data?.entity;
          if (entity) {
            const artists = (entity.artists || []).map(a => a.name).filter(Boolean).join(', ');
            const covers = entity.visualIdentity?.image || [];
            let coverUrl = '';
            if (covers.length > 0) {
              const best = covers.reduce((prev, curr) => ((curr.maxWidth || 0) > (prev.maxWidth || 0) ? curr : prev), covers[0]);
              coverUrl = best.url || '';
            }
            const durMs = entity.duration || 0;

            return {
              id: entity.id || trackId,
              title: entity.name || entity.title || 'Spotify Track',
              artists: artists || 'Unknown Artist',
              duration_ms: durMs,
              duration: this.formatDuration(durMs),
              thumbnail: coverUrl,
              preview_url: entity.audioPreview?.url || null
            };
          }
        }
      }
    } catch {
      // Fallback ke oEmbed
    }

    // 2. Fallback: oEmbed API resmi Spotify
    try {
      const oembedRes = await fetch(`https://open.spotify.com/oembed?url=https://open.spotify.com/track/${trackId}`, {
        headers: { 'User-Agent': DEFAULT_UA },
        signal: AbortSignal.timeout(5000)
      });
      if (oembedRes.ok) {
        const oembed = await oembedRes.json();
        const rawTitle = oembed.title || 'Spotify Track';
        // Format oembed.title biasanya "Title by Artist"
        let title = rawTitle;
        let artists = 'Spotify Artist';
        if (rawTitle.includes(' by ')) {
          const split = rawTitle.split(' by ');
          title = split[0].trim();
          artists = split.slice(1).join(' by ').trim();
        }

        return {
          id: trackId,
          title: title,
          artists: artists,
          duration_ms: 0,
          duration: '0:00',
          thumbnail: oembed.thumbnail_url || '',
          preview_url: null
        };
      }
    } catch {
      // Gagal
    }

    throw new Error('Gagal mengambil metadata lagu dari Spotify.');
  }

  /**
   * Search YouTube untuk audio matching
   */
  static async searchYouTube(query) {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Accept-Language': 'en-US,en;q=0.9'
      },
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/ytInitialData\s*=\s*({.+?});<\/script>/);
    if (match) {
      try {
        const data = JSON.parse(match[1]);
        const contents = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents || [];
        for (const item of contents) {
          const v = item.videoRenderer;
          if (v && v.videoId) {
            return `https://www.youtube.com/watch?v=${v.videoId}`;
          }
        }
      } catch {}
    }
    const vidMatch = html.match(/\/watch\?v=([a-zA-Z0-9_-]{11})/);
    if (vidMatch) {
      return `https://www.youtube.com/watch?v=${vidMatch[1]}`;
    }
    return null;
  }

  /**
   * Search Tracks via Spotify Partner API
   */
  static async search(query, limit = 5) {
    const q = String(query || '').trim();
    if (!q) {
      throw new Error("Parameter pencarian 'q' tidak boleh kosong.");
    }
    const lim = Math.max(1, Math.min(15, parseInt(limit, 10) || 5));
    let token = await this.getEmbedToken();

    const body = {
      variables: {
        searchTerm: q,
        offset: 0,
        limit: lim,
        numberOfTopResults: lim,
        includeAudiobooks: false,
        includeArtistHasConcertsField: false,
        includePreReleases: false,
        includeAlbumPreReleases: false,
        includeAuthors: false,
        includeEpisodeContentRatingsV2: false,
        isPrefix: null,
        sectionFilters: ['GENERIC']
      },
      operationName: 'searchDesktop',
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: SPOTIFY_SEARCH_HASH
        }
      }
    };

    const doFetch = (tok) => fetch(SPOTIFY_PARTNER_URL, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Accept-Language': 'id',
        'Authorization': `Bearer ${tok}`,
        'Content-Type': 'application/json;charset=UTF-8',
        'Origin': 'https://open.spotify.com',
        'Referer': 'https://open.spotify.com/'
      },
      body: JSON.stringify(body)
    });

    let res = await doFetch(token);
    if (res.status === 401) {
      tokenCache.value = null;
      tokenCache.expiresAt = 0;
      token = await this.getEmbedToken();
      res = await doFetch(token);
    }

    if (!res.ok) {
      throw new Error(`Spotify Partner API HTTP error: ${res.status}`);
    }

    const json = await res.json();
    const rawItems = json?.data?.searchV2?.tracksV2?.items || [];
    const tracks = [];

    for (const it of rawItems) {
      const t = it?.item?.data;
      if (!t) continue;
      if (t.playability && t.playability.playable === false) continue;

      const artists = (t.artists?.items || [])
        .map((a) => a.profile?.name)
        .filter(Boolean)
        .join(', ');

      const covers = t.albumOfTrack?.coverArt?.sources || [];
      let coverUrl = '';
      if (covers.length > 0) {
        const best = covers.reduce((prev, curr) => (curr.height > prev.height ? curr : prev), covers[0]);
        coverUrl = best.url;
      }

      const durMs = t.duration?.totalMilliseconds || 0;

      tracks.push({
        id: t.id,
        name: t.name,
        artists: artists || 'Unknown Artist',
        album: t.albumOfTrack?.name || '',
        duration_ms: durMs,
        duration_fmt: this.formatDuration(durMs),
        cover_url: coverUrl,
        uri: t.uri || `spotify:track:${t.id}`
      });
    }

    return {
      success: true,
      query: q,
      count: tracks.length,
      data: tracks
    };
  }

  /**
   * Download Spotify Track Audio
   * Waterfall:
   * 1. Extract Track Metadata via Spotify Embed / oEmbed
   * 2. High-Quality Audio Matcher (SaveTube VIP / YTUltra)
   * 3. Fallback to Official Spotify CDN 30s Preview Stream
   */
  static async download(urlOrId) {
    const trackId = await this.extractId(urlOrId);
    if (!trackId) {
      throw new Error('URL atau ID Spotify Track tidak valid.');
    }

    const cacheKey = `spotify:${trackId}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    // 1. Ambil metadata Spotify
    const meta = await this.getTrackMetadata(trackId);

    // 2. Match Audio via DownloaderService.youtube
    try {
      const query = `${meta.artists} - ${meta.title} Audio`;
      const ytUrl = await this.searchYouTube(query);

      if (ytUrl) {
        const { DownloaderService } = await import('./downloaderService.js');
        const ytResult = await DownloaderService.youtube(ytUrl);
        const audioItem = (ytResult.items || []).find(it => it.kind === 'audio');
        if (audioItem && audioItem.url) {
          const result = {
            success: true,
            data: {
              id: trackId,
              title: meta.title,
              artists: meta.artists,
              duration: meta.duration,
              duration_ms: meta.duration_ms,
              thumbnail: meta.thumbnail,
              download_url: audioItem.url,
              preview_url: meta.preview_url,
              quality: audioItem.quality || '320kbps',
              source: ytResult.engine || 'savetube'
            }
          };
          mediaCache.set(cacheKey, result, 900); // 15 menit
          return result;
        }
      }
    } catch {
      // YouTube audio matching gagal, coba fallback preview
    }

    // 3. Fallback: Official CDN Preview
    if (meta.preview_url) {
      const result = {
        success: true,
        data: {
          id: trackId,
          title: meta.title,
          artists: meta.artists,
          duration: meta.duration,
          duration_ms: meta.duration_ms,
          thumbnail: meta.thumbnail,
          download_url: meta.preview_url,
          preview_url: meta.preview_url,
          quality: '128kbps (preview)',
          source: 'spotify_cdn'
        }
      };
      mediaCache.set(cacheKey, result, 900);
      return result;
    }

    throw new Error('Gagal mengunduh audio Spotify: Audio stream tidak dapat ditemukan.');
  }
}
