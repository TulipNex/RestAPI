/**
 * PIHPS Service — Pusat Informasi Harga Pangan Strategis Nasional (Bank Indonesia)
 * Sumber: https://www.bi.go.id/hargapangan/WebSite/TabelHarga
 */

const PIHPS_BASE = 'https://www.bi.go.id/hargapangan/WebSite/TabelHarga';
let provincesCache = {
  data: null,
  expiresAt: 0
};

export class SembakoService {
  /**
   * Mengambil daftar provinsi Bank Indonesia (Cache 12 jam)
   */
  static async getProvinces() {
    const now = Date.now();
    if (provincesCache.data && now < provincesCache.expiresAt) {
      return provincesCache.data;
    }

    const res = await fetch(`${PIHPS_BASE}/GetRefProvince`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      },
      signal: AbortSignal.timeout(15000)
    });

    if (!res.ok) {
      throw new Error(`BI GetRefProvince error: HTTP ${res.status}`);
    }

    const json = await res.json();
    const list = json.data || [];
    provincesCache = {
      data: list,
      expiresAt: now + 12 * 60 * 60 * 1000
    };
    return list;
  }

  /**
   * Mencari ID dan nama provinsi berdasarkan keyword / string
   */
  static async resolveProvince(keyword) {
    const provinces = await this.getProvinces();
    if (!keyword) {
      // Default DKI Jakarta (ID 12) atau Nasional (ID 0)
      const jkt = provinces.find((p) => p.name.toLowerCase().includes('jakarta'));
      return jkt || provinces[0];
    }

    const query = String(keyword).trim().toLowerCase();
    const match = provinces.find((p) =>
      p.id.toString() === query ||
      p.name.toLowerCase().includes(query)
    );

    if (!match) {
      throw new Error(`Provinsi '${keyword}' tidak ditemukan di sistem BI.`);
    }
    return match;
  }

  /**
   * Helper parsing periode / rentang tanggal ala wabot-go:
   * - Format -N (misal: -7, -14, -30) -> N hari terakhir
   * - Format DD/MM/YYYY-DD/MM/YYYY (misal: 01/11/2026-20/11/2026) -> rentang tanggal
   * - Format DD/MM/YYYY atau YYYY-MM-DD -> tanggal tunggal
   * - Default bila kosong: 7 hari terakhir
   */
  static parsePeriod(periodStr, startDate, endDate) {
    const today = new Date();
    const fmtISO = (d) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    if (periodStr && typeof periodStr === 'string') {
      const raw = periodStr.trim().replace(/\s+/g, '');
      // Format -N (misal: -7, -14, -30)
      if (raw.startsWith('-')) {
        const days = parseInt(raw.slice(1), 10);
        if (!isNaN(days) && days >= 1 && days <= 62) {
          const start = new Date(today.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
          return { start: fmtISO(start), end: fmtISO(today) };
        }
      }

      // Format DD/MM/YYYY-DD/MM/YYYY
      const rangeMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})-(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (rangeMatch) {
        const [, d1, m1, y1, d2, m2, y2] = rangeMatch;
        const start = new Date(parseInt(y1, 10), parseInt(m1, 10) - 1, parseInt(d1, 10));
        const end = new Date(parseInt(y2, 10), parseInt(m2, 10) - 1, parseInt(d2, 10));
        return { start: fmtISO(start), end: fmtISO(end) };
      }

      // Format DD/MM/YYYY tunggal
      const singleMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (singleMatch) {
        const [, d, m, y] = singleMatch;
        const dt = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
        return { start: fmtISO(dt), end: fmtISO(dt) };
      }

      // Format YYYY-MM-DD tunggal
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return { start: raw, end: raw };
      }
    }

    // Fallback bila menggunakan startDate & endDate manual atau default 7 hari terakhir
    const end = endDate ? new Date(endDate) : today;
    const start = startDate ? new Date(startDate) : new Date(end.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { start: fmtISO(start), end: fmtISO(end) };
  }

  /**
   * Mengambil data harga sembako pasar tradisional untuk provinsi tertentu
   */
  static async getPrice(provinceInput, periodInput, startDate, endDate) {
    const prov = await this.resolveProvince(provinceInput);
    const { start: sDate, end: eDate } = this.parsePeriod(periodInput, startDate, endDate);

    const params = new URLSearchParams({
      price_type_id: '1', // Pasar Tradisional
      tipe_laporan: '1',  // Laporan Harian
      province_id: prov.id.toString(),
      start_date: `${sDate}T00:00:00`,
      end_date: `${eDate}T00:00:00`
    });

    const res = await fetch(`${PIHPS_BASE}/GetGridDataDaerah?${params.toString()}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      },
      signal: AbortSignal.timeout(25000)
    });

    if (!res.ok) {
      throw new Error(`BI GetGridDataDaerah error: HTTP ${res.status}`);
    }

    const json = await res.json();
    const rawData = json.data || [];
    if (rawData.length === 0) {
      return {
        success: true,
        province: prov,
        period: { start: sDate, end: eDate },
        items: []
      };
    }

    // Ekstrak kolom tanggal (misal "15/11/2026")
    const dateKeys = new Set();
    rawData.forEach((row) => {
      Object.keys(row).forEach((k) => {
        if (!['no', 'name', 'level', 'id'].includes(k)) {
          dateKeys.add(k);
        }
      });
    });

    // Urutkan tanggal
    const dates = Array.from(dateKeys).sort((a, b) => {
      const pA = a.split('/').reverse().join('');
      const pB = b.split('/').reverse().join('');
      return pA.localeCompare(pB);
    });

    // Parse komoditas
    const items = rawData.map((row) => {
      const prices = {};
      dates.forEach((d) => {
        const val = row[d];
        if (val && typeof val === 'string' && val.trim() !== '-' && val.trim() !== '') {
          // Bersihkan angka format rupiah BI (contoh "15,800" atau "15.800")
          const cleanNum = val.replace(/\./g, '').replace(/,/g, '');
          const parsed = parseInt(cleanNum, 10);
          prices[d] = isNaN(parsed) ? null : parsed;
        } else {
          prices[d] = null;
        }
      });

      return {
        no: row.no != null ? String(row.no) : '',
        name: row.name || '',
        level: row.level != null ? Number(row.level) : 1, // 1 = Kategori utama, 2 = Sub-komoditas
        prices
      };
    });

    return {
      success: true,
      province: {
        id: prov.id,
        name: prov.name
      },
      period: {
        start: sDate,
        end: eDate,
        columns: dates
      },
      total_commodities: items.length,
      items
    };
  }
}
