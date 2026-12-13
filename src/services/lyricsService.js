/**
 * Lyrics Service — LRC Lyrics Extractor via LRCLIB
 * Endpoint: https://lrclib.net/api/search?q=...
 */

export class LyricsService {
  /**
   * Search Lyrics from LRCLIB
   * @param {string} query - Judul lagu atau nama artis
   * @param {number} limit - Batas jumlah output (default: 5)
   * @param {string} type - 'all' (default), 'plain' (biasa), atau 'synced' (ber-timestamp)
   */
  static async search(query, limit = 5, type = 'all') {
    const q = String(query || '').trim();
    if (!q) {
      throw new Error("Parameter 'q' (judul lagu/artis) tidak boleh kosong.");
    }
    const lim = Math.max(1, Math.min(15, parseInt(limit, 10) || 5));
    const targetType = String(type || 'all').toLowerCase();

    const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122.0.0.0 Safari/537.36'
      },
      signal: AbortSignal.timeout(15000)
    });

    if (!res.ok) {
      throw new Error(`LRCLIB error: HTTP ${res.status}`);
    }

    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) {
      return {
        success: true,
        query: q,
        type: targetType,
        count: 0,
        data: []
      };
    }

    let filtered = items;
    if (targetType === 'synced') {
      filtered = filtered.filter((item) => (item.syncedLyrics || '').trim().length > 0);
    } else if (targetType === 'plain') {
      filtered = filtered.filter((item) => (item.plainLyrics || '').trim().length > 0);
    }

    const results = filtered.slice(0, lim).map((item) => {
      const plain = (item.plainLyrics || '').trim();
      const synced = (item.syncedLyrics || '').trim();

      const out = {
        id: item.id,
        title: item.trackName || '-',
        artist: item.artistName || '-',
        album: item.albumName || '',
        duration_sec: item.duration || 0,
        instrumental: Boolean(item.instrumental)
      };

      if (targetType === 'plain') {
        out.plainLyrics = plain;
        out.lyrics = plain;
      } else if (targetType === 'synced') {
        out.syncedLyrics = synced;
        out.lyrics = synced;
      } else {
        out.plainLyrics = plain;
        out.syncedLyrics = synced;
      }

      return out;
    });

    return {
      success: true,
      query: q,
      type: targetType,
      count: results.length,
      data: results
    };
  }
}
