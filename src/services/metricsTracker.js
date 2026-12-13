/**
 * In-memory Request Tracker & Metrics Collector
 * Dibatasi 50 riwayat terakhir dengan batas memori ketat (panel constraint)
 */

const MAX_OUTPUT_BYTES = 32 * 1024;
const SENSITIVE_QUERY = /([?&](?:apiKey|apikey|api_key|key|token|secret)=)[^&]*/gi;

export class MetricsTracker {
  constructor() {
    this.totalRequests = 0;
    this.successfulRequests = 0; // 2xx & 3xx
    this.failedRequests = 0;     // 4xx & 5xx
    this.maxLogs = 50;
    this.maxOutputBytes = MAX_OUTPUT_BYTES;
    this.history = []; // Array of { id, time, route, path, status, durationMs, ip, success, output, ... }
  }

  /**
   * Hanya catat request ke endpoint API yang benar-benar terdaftar.
   * Health check (polling dashboard), auth, static asset, 404, dan preflight
   * OPTIONS tidak masuk riwayat.
   */
  shouldTrack(method, route) {
    if (!route || method === 'OPTIONS') return false;
    if (!route.startsWith('/api/v1')) return false;
    if (route.startsWith('/api/v1/health')) return false;
    if (route.startsWith('/api/v1/auth')) return false;
    return true;
  }

  /**
   * Samarkan nilai query sensitif (API key) sebelum disimpan/ditampilkan.
   */
  static redactUrl(url) {
    return String(url).replace(SENSITIVE_QUERY, '$1***');
  }

  record(method, url, status, durationMs, ip, meta = {}) {
    const route = meta.route || null;
    if (!this.shouldTrack(method, route)) {
      return;
    }

    this.totalRequests++;
    const isSuccess = status >= 200 && status < 400;
    if (isSuccess) {
      this.successfulRequests++;
    } else {
      this.failedRequests++;
    }

    // Format jam lokal Jakarta / server (HH:mm:ss)
    const now = new Date();
    const timeStr = now.toLocaleTimeString('id-ID', { hour12: false });

    // Sanitize path (redaksi query sensitif + batasi panjang untuk efisiensi memori)
    const redactedPath = MetricsTracker.redactUrl(url);
    const cleanPath = redactedPath.length > 120 ? redactedPath.slice(0, 117) + '...' : redactedPath;

    // Simpan output JSON bila ukurannya wajar; selain itu hanya tandai truncated.
    const payload = meta.payload && typeof meta.payload === 'object' ? meta.payload : null;
    const outputSize = payload ? Number(payload.size) || 0 : 0;
    let output = null;
    let outputTruncated = false;
    if (payload) {
      if (outputSize > this.maxOutputBytes) {
        outputTruncated = true;
      } else if (typeof payload.body === 'string') {
        output = payload.body;
      }
    }

    const entry = {
      id: this.totalRequests,
      time: timeStr,
      fullTime: now.toISOString(),
      method,
      route,
      path: cleanPath,
      status,
      durationMs: Math.round(durationMs * 100) / 100,
      ip: ip || '127.0.0.1',
      success: isSuccess,
      hasOutput: output !== null,
      outputBytes: outputSize || null,
      outputTruncated,
      output
    };

    this.history.unshift(entry);
    if (this.history.length > this.maxLogs) {
      this.history.pop();
    }
  }

  /**
   * Riwayat untuk dashboard: tanpa body output agar polling /health tetap ringan.
   */
  getStats() {
    const successRate = this.totalRequests > 0
      ? Math.round((this.successfulRequests / this.totalRequests) * 1000) / 10
      : 100;

    const history = this.history.map(({ output, ...rest }) => rest);

    return {
      total: this.totalRequests,
      success: this.successfulRequests,
      failed: this.failedRequests,
      successRate: successRate,
      history
    };
  }

  /**
   * Detail satu request (termasuk output JSON) untuk endpoint detail dashboard.
   */
  getEntry(id) {
    const numericId = Number(id);
    if (!Number.isFinite(numericId)) return null;
    return this.history.find(entry => entry.id === numericId) || null;
  }
}

export const tracker = new MetricsTracker();
