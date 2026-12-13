/**
 * Stock Photo Downloader Service
 * Provider: steptodown.com (Shutterstock, Getty Images, iStock - No Watermark)
 */

import { mediaCache } from '../utils/quickCache.js';

const STEPTO_HOST = 'https://steptodown.com/';
const RE_STEPTODOWN_LINK = /href="(images\/steptodown\.com\d+\.(?:jpg|jpeg|png|webp))"/i;

const TOOL_MAP = {
  shutterstock: 'shutterstock-downloader',
  getty: 'getty-images-downloader',
  istock: 'istock-downloader'
};

export class StockService {
  /**
   * Deteksi tool steptodown dari URL atau parameter tipe
   */
  static resolveTool(urlOrId, explicitType) {
    if (explicitType && TOOL_MAP[explicitType.toLowerCase()]) {
      return TOOL_MAP[explicitType.toLowerCase()];
    }

    const str = String(urlOrId || '').toLowerCase();
    if (str.includes('shutterstock.com') || /^\d{5,15}$/.test(urlOrId.trim())) {
      return TOOL_MAP.shutterstock;
    }
    if (str.includes('gettyimages.com')) {
      return TOOL_MAP.getty;
    }
    if (str.includes('istockphoto.com')) {
      return TOOL_MAP.istock;
    }
    return TOOL_MAP.shutterstock;
  }

  /**
   * Ekstrak ID Shutterstock jika berupa URL
   */
  static extractShutterstockId(raw) {
    const s = String(raw || '').trim();
    const idMatch = s.match(/(?:image-photo|image-vector|image-illustration)\/[^/]*?-(\d+)/i) ||
                    s.match(/shutterstock\.com\/[^/]+\/(\d+)/i) ||
                    s.match(/(\d{6,15})/);
    return idMatch ? idMatch[1] : s;
  }

  /**
   * Download foto stok tanpa watermark
   */
  static async download(input, toolType) {
    const rawInput = String(input || '').trim();
    if (!rawInput) {
      throw new Error("Parameter 'url' atau ID aset stok tidak boleh kosong.");
    }

    const tool = this.resolveTool(rawInput, toolType);
    let resolvedInput = rawInput;

    // Untuk shutterstock, steptodown bekerja paling andal bila diberi ID numerik
    if (tool === TOOL_MAP.shutterstock) {
      resolvedInput = this.extractShutterstockId(rawInput);
    }

    const cacheKey = `stock:${resolvedInput}:${tool}`;
    const cached = mediaCache.get(cacheKey);
    if (cached) return { ...cached, fromCache: true };

    const base = `${STEPTO_HOST}${tool}/`;
    const form = new URLSearchParams();
    form.append('url', resolvedInput);

    const res = await fetch(`${base}get.php`, {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'Origin': 'https://steptodown.com',
        'Referer': `${base}`
      },
      body: form.toString(),
      signal: AbortSignal.timeout(25000)
    });

    if (!res.ok) {
      throw new Error(`Server stok steptodown error: HTTP ${res.status}`);
    }

    const html = await res.text();
    const match = html.match(RE_STEPTODOWN_LINK);
    if (!match || !match[1]) {
      throw new Error('Gambar tidak ditemukan atau URL/ID tidak didukung.');
    }

    const fullImageUrl = `${base}${match[1]}`;
    const filename = match[1].split('/').pop();

    const response = {
      success: true,
      platform: tool.replace('-downloader', '').replace('-images', ''),
      input: rawInput,
      resolved_id: resolvedInput,
      download_url: fullImageUrl,
      filename: filename
    };
    mediaCache.set(cacheKey, response, 600); // 10 menit
    return response;
  }
}
