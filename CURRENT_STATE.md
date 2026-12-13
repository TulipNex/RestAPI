# CURRENT_STATE.md — Status Terakhir Flora Gateway API

Terakhir diperbarui: 2026-11-21
Status Layanan: **ONLINE & OPERASIONAL (OPTIMIZED: PARALLEL RACE & IN-MEMORY CACHE)**
URL Server Publik: `https://florago.dnsp.my.id` (Port alokasi XMPanels: 5022)
SFTP: kredensial & server ID di `.env.scripts` lokal (`SFTP_HOST`, `SFTP_PORT`, `SFTP_USERNAME`, `SFTP_PASSWORD`, `SFTP_SERVER_ID`) — tidak dicatat di repo

---

## 1. Arsitektur Performa Tinggi (Parallel Racing & Smart Cache)
- **Parallel Multi-Engine Racing (`raceFirstValid`)**:
  - Alih-alih antre sekuensial (waterfall lambat), scraper Instagram, TikTok, Spotify, dan Web Search menembak engine-engine secara konkuren. Engine mana pun yang tercepat dan mengembalikan media valid langsung menyelesaikan request tanpa menunggu engine lain timeout.
- **In-Memory Fast Cache (`src/utils/quickCache.js`)**:
  - Ukuran terkontrol (< 2 MB RAM) dengan batas kapasitas maksimal dan TTL terotomatisasi (10-15 menit untuk media/downloader, 5 menit untuk search, 3-5 menit untuk sepak bola).
  - Kecepatan respons saat cache hit: **< 1 ms**.
- **Pangkas Timeout Fallback**: Timeout upstream dipangkas dari 15-35 detik menjadi 4-6 detik, mencegah request tersangkut.

---

## 1. Ringkasan Endpoint Aktif

### Downloader (`/api/v1/download/...`)
- `GET & POST /api/v1/download`: Universal auto-detect (YouTube, Spotify, Stock, TikTok, IG, FB, X, Pinterest, BK)
- `GET & POST /api/v1/download/tiktok`: Video tanpa watermark & album foto
- `GET & POST /api/v1/download/instagram`: Reel, Post, Carousel
- `GET & POST /api/v1/download/facebook`: Video SD & HD
- `GET & POST /api/v1/download/twitter`: Video & GIF
- `GET & POST /api/v1/download/youtube`: Video MP4 & Audio MP3
- `GET & POST /api/v1/download/pinterest`: Pin video & image
- `GET & POST /api/v1/download/bk`: Embed iframe resolver (xpvid, vdy, vidovr, jwplyr)
- `GET & POST /api/v1/download/spotify`: Spotify track downloader (Nexray & Musicfab waterfall)
- `GET & POST /api/v1/download/stock`: Stock photo downloader tanpa watermark (Shutterstock, Getty Images, iStock)
- `GET & POST /api/v1/download/threads`: Post Threads (video/gambar) via crawler SSR + fallback

### TikTok Viewer (`/api/v1/tiktok-viewer`)
- `GET & POST /api/v1/tiktok-viewer`: Profil & konten TikTok publik via tik.ninja (`q`, `type=profile|stories|reposts`, `count`, `cursor`)
- `GET & POST /api/v1/tiktok-viewer/post`: Detail satu post/photo (`url`, `q`, atau `id`)
- `GET /api/v1/tiktok-viewer/download`: Proxy stream unduhan video/audio (`token` dari `download_token`/`audio_token`, `filename`)
- Alias lama: `GET & POST /api/v1/tikview`

### Music & Tools (`/api/v1/...`)
- `GET /api/v1/spotify/search`: Pencarian katalog lagu resmi Spotify Partner GraphQL API (mendukung `q` dan `limit`)
- `GET /api/v1/tools/lyrics`: LRCLIB lirik lagu (mendukung `q`, `limit`, dan `type=all|plain|synced`)
- `GET & POST /api/v1/tools/shazam`: Pengenalan musik via DSP FFT fingerprinting & Apple Shazam API

### Sepak Bola Dedicated (`/api/v1/football/...`)
- `GET /api/v1/football/standings`: Klasemen resmi liga sepak bola Eropa (ESPN)
- `GET /api/v1/football/schedule`: Jadwal pertandingan pekan berjalan (OneFootball & ESPN)
- `GET /api/v1/football/results`: Hasil skor akhir pertandingan selesai (OneFootball & ESPN)

### Info Publik (`/api/v1/info/...`)
- `GET /api/v1/info/sembako`: Harga sembako Bank Indonesia (PIHPS) per provinsi dengan filter `periode` format `-N` atau `DD/MM/YYYY-DD/MM/YYYY` ala `wabot-go`
- `GET /api/v1/info/sembako/provinces`: Daftar 34 provinsi BI

### Search & Reader (`/api/v1/...`)
- `GET & POST /api/v1/search`: Web search multi-engine (DuckDuckGo & Google Lite)
- `GET & POST /api/v1/search/tiktok`: Pencarian video TikTok via browser scraper (`q`, `limit`, `pages`, `timeout`), memakai Chromium + `scripts/scrape-tiktoksearch.cjs`
- `GET /api/v1/reader`: Ekstraktor artikel bersih ke format Markdown murni

### System & Monitoring
- `GET /api/v1/health`: Uptime, memori RAM, statistik request (total, success, failed, rate), dan live history log
- `GET /`: Interactive Retro Geometric Web Dashboard dengan kartu endpoint interaktif, dropdown liga, input filter periode, dan tombol Copy JSON
