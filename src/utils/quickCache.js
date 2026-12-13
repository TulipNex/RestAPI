/**
 * In-Memory Fast Cache with TTL & Size Limit (LRU-like / FIFO)
 * Memory-efficient: < 2MB footprint, prevents panel memory bloat
 */

class QuickCache {
  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    if (!key) return null;
    const entry = this.store.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }

    return entry.value;
  }

  set(key, value, ttlSeconds = 300) {
    if (!key || value === undefined) return;

    if (this.store.size >= this.maxEntries) {
      // Hapus entri pertama (tertua)
      const firstKey = this.store.keys().next().value;
      if (firstKey) this.store.delete(firstKey);
    }

    this.store.set(key, {
      value,
      expiresAt: Date.now() + (ttlSeconds * 1000)
    });
  }

  has(key) {
    return this.get(key) !== null;
  }

  delete(key) {
    this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }

  flush() {
    this.clear();
  }
}

/**
 * Menjalankan beberapa promise scraper secara paralel.
 * Mengembalikan hasil tercepat yang valid menurut fungsi validator.
 * Jika satu engine lambat / error, engine lain yang lebih cepat langsung menang.
 *
 * @param {Array<() => Promise<any>>} tasks - Daftar fungsi async pemanggil engine
 * @param {(result: any) => boolean} isValid - Fungsi validasi hasil engine
 * @param {string} taskName - Nama tugas untuk logging error
 * @returns {Promise<any>}
 */
export async function raceFirstValid(tasks, isValid = (r) => !!r, taskName = 'Operation') {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error(`${taskName}: Tidak ada engine yang disediakan.`);
  }

  return new Promise((resolve, reject) => {
    let completedCount = 0;
    let hasResolved = false;
    const errors = [];

    tasks.forEach((taskFn, idx) => {
      Promise.resolve()
        .then(() => taskFn())
        .then((res) => {
          if (!hasResolved && isValid(res)) {
            hasResolved = true;
            resolve(res);
          } else {
            errors.push(`Engine ${idx + 1}: Respon tidak valid / kosong`);
            completedCount++;
            if (completedCount === tasks.length && !hasResolved) {
              reject(new Error(`${taskName} gagal di semua engine: ${errors.join(' | ')}`));
            }
          }
        })
        .catch((err) => {
          errors.push(`Engine ${idx + 1}: ${err.message || err}`);
          completedCount++;
          if (completedCount === tasks.length && !hasResolved) {
            reject(new Error(`${taskName} gagal di semua engine: ${errors.join(' | ')}`));
          }
        });
    });
  });
}

// Instance global cache untuk berbagai modul
export const mediaCache = new QuickCache(400); // 400 entri video/foto downloader
export const searchCache = new QuickCache(200); // 200 entri web search
export const footballCache = new QuickCache(50); // 50 entri klasemen & jadwal bola
export const tiktokViewerCache = new QuickCache(40); // 40 entri profil/konten tik.ninja
