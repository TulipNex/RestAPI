# Implementation Roadmap & Task State
## Project: Flora Gateway API (RestAPI)
**Root Path:** `D:\DevProject\RestAPI`  
**Current Status:** Phase 1, Phase 2, & Phase 3 Core Complete  
**Last Updated:** November 2026  

---

## 1. Quick Context for New Agent
Project ini adalah backend microservice berbasis Node.js (Fastify) yang di-deploy di panel hosting **XMPanels (Pterodactyl Container server ID: `<dari .env.scripts>`)**. Tugas utamanya adalah menyediakan REST API untuk:
1. **Web Search**: Scraping hasil pencarian multi-engine (DuckDuckGo HTML scraper & Bing fallback) tanpa kuota berbayar.
2. **Web Reader**: Mengekstrak isi artikel web bersih dan mengubahnya ke format Markdown agar hemat token bagi Flora Agent di `wabot-go`.
3. **Future Microservices**: Media transcode (FFmpeg), YT-DLP downloader, dan browser automation.

API ini dipanggil oleh WhatsApp Bot `wabot-go` (terletak di `D:\DevProject\wabot-go`) via HTTP client native tools.

---

## 2. Checklist & Progress Tracking

### [x] Phase 1: Local Foundation & Core Services
- [x] **Dokumen Spesifikasi**:
  - `PRD.md`: Rincian arsitektur, parameter, dan skema output.
  - `AGENTS.md`: Aturan main AI, batas memori panel, dan konfigurasi MCP/SFTP ganda.
  - `ROADMAP.md`: Dokumen state tracker ini.
- [x] **Project Setup**:
  - [x] Inisialisasi `package.json` dengan dependency Fastify, `@mozilla/readability`, `linkedom`, `cheerio`, `turndown`, `pino`.
  - [x] Buat file konfigurasi `.env.example` dan `src/config.js`.
  - [x] Setup `src/server.js` dengan Fastify, health check, dan rate limiter.
  - [x] Setup middleware autentikasi `X-API-Key` / `Bearer` di `src/middleware/auth.js`.
- [x] **Search Service**:
  - [x] Implementasi `src/services/searchService.js` (DuckDuckGo HTML & Bing Search auto-fallback tanpa API key).
  - [x] Registrasi route `GET` dan `POST` `/api/v1/search` di `src/routes/search.js`.
- [x] **Reader Service**:
  - [x] Implementasi `src/services/readerService.js` (HTML fetcher + Readability + Markdown converter via Turndown).
  - [x] Registrasi route `GET` dan `POST` `/api/v1/reader` di `src/routes/reader.js`.
- [x] **Testing & Verification**:
  - [x] Unit test endpoint `/api/v1/health`, `/api/v1/search`, dan `/api/v1/reader` (semua lulus).

### [x] Phase 2: Deployment to XMPanels (Pterodactyl server `<dari .env.scripts>`)
- [x] Server ID didapatkan (`<dari .env.scripts>`) dan SFTP terhubung (`sftp.xmpanels.pp.ua:2026`).
- [x] Sinkronisasi seluruh file proyek (`src/`, `package.json`, `.env`, `.env.example`, `README.md`) ke server remote.
- [x] Remote `node_modules` terverifikasi lengkap (89 packages termasuk Fastify & Linkedom).
- [x] Set wrapper entrypoint container `/run.js` agar langsung mengeksekusi `src/server.js` saat container start/restart.
- [x] Siapkan header MCP independen di `D:\DevProject\RestAPI\.agents\headers.txt`.

### [x] Phase 3: Integration with WhatsApp Bot (`wabot-go`)
- [x] Perbarui tool `web_search` di `internal/ai/tools/native/web_search.go` agar memanggil Flora Gateway API `/api/v1/search` sebagai opsi utama dengan fallback ke Tavily dan Brave.
- [x] Buat tool AI baru `web_reader` di `internal/ai/tools/native/web_reader.go` yang memanfaatkan endpoint `/api/v1/reader`.
- [x] Unit test di `wabot-go` (`web_search_test.go` dan `web_reader_test.go`) lulus 100%.

### [ ] Phase 4: TikTok Viewer (tik.ninja)
- [x] `TiktokViewerService` (sesi token + seed, envelope AES-256-CBC, retry 403, cache 3 menit).
- [x] Route `GET & POST /api/v1/tiktok-viewer`, `/tiktok-viewer/post`, `/tiktok-viewer/download`, alias `/tikview`.
- [x] Unit test `test/tiktokViewer.test.js` (parse/normalize, tanpa jaringan).
- [x] Kartu dashboard + dokumentasi `README.md`/`CURRENT_STATE.md`.
- [x] Deploy ke container `<dari .env.scripts>` dan verifikasi live (profil, post, download proxy, 400/401).

---

## 3. Important Environment Variables
| Variable | Description | Example / Default |
| :--- | :--- | :--- |
| `PORT` | Port server lokal / port panel | `3000` / `$SERVER_PORT` |
| `HOST` | Bind address (0.0.0.0 untuk Pterodactyl) | `0.0.0.0` |
| `API_KEY` | Secret token untuk otorisasi client | `<required, from .env>` |
| `NODE_ENV` | Mode lingkungan | `production` / `development` |
| `ENABLE_PUPPETEER` | Flag apakah browser headless diaktifkan | `false` (default: false to save RAM) |
| `FLORA_GATEWAY_URL` | URL Gateway RestAPI untuk wabot-go | `http://<PANEL_HOST>:<PORT>` |
| `FLORA_GATEWAY_KEY` | Kunci API RestAPI untuk wabot-go | `<required, from .env>` |
