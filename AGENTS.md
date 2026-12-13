# AGENTS.md — Flora Gateway API (RestAPI)

REST API Gateway serbaguna berbasis Node.js (Fastify/Express) yang di-deploy di **XMPanels (Pterodactyl Panel)**. API ini bertindak sebagai *service offloader* untuk bot WhatsApp (`wabot-go`) dan berbagai AI agents (misal web search, web reader, media converter).

Entry Point: `src/server.js` | Runtime: Node.js v22+ LTS | Workspace: `D:\DevProject\RestAPI`

---

## 1. Arsitektur & Peran Layanan

- **Tujuan Utama**: Memindahkan komputasi berat (scraping web, parsing DOM, rendering headless browser, pemrosesan file) dari panel bot WhatsApp ke server API dedicated ini di XMPanels.
- **Konsumen Utama**: Bot WhatsApp `wabot-go` (Flora Agent) via HTTP client Go standar.
- **Akses Jaringan**: Dihubungkan ke internet publik menggunakan **Cloudflared Tunnel** (Domain HTTPS) atau port alokasi Pterodactyl.
- **Keamanan**: Setiap request diproteksi dengan header wajib `X-API-Key: <SECRET>` atau `Authorization: Bearer <SECRET>`.

---

## 2. Struktur Direktori

```text
D:\DevProject\RestAPI\
├── AGENTS.md              # Pedoman kerja AI agent di workspace ini (file ini)
├── PRD.md                 # Product Requirements Document detail
├── README.md              # Dokumentasi & panduan setup/deployment
├── package.json           # Dependensi Node.js
├── .env.example           # Template environment variable (PORT, API_KEY, dll.)
├── src/
│   ├── server.js          # Inisialisasi Fastify/Express, middleware, & listen port
│   ├── config.js          # Loader environment & validasi konfigurasi
│   ├── middleware/
│   │   ├── auth.js        # Validasi X-API-Key / Bearer Token
│   │   └── errorHandler.js# Centralized error handler JSON
│   ├── routes/
│   │   ├── health.js      # GET /api/v1/health (monitoring RAM & uptime)
│   │   ├── search.js      # GET /api/v1/search (web search multi-engine)
│   │   └── reader.js      # GET /api/v1/reader (ekstraktor artikel bersih -> Markdown)
│   └── services/
│       ├── searchService.js # Scraper DuckDuckGo / Google Lite
│       └── readerService.js # Readability DOM & converter Markdown
```

---

## 3. Aturan Pengembangan (Development Rules)

1. **Efisiensi Memori (Panel Constraint)**:
   - Server berjalan pada container Pterodactyl dengan resource terbatas (1-2 core, RAM 512MB-1GB).
   - Hindari memory leak: jangan simpan state besar di memori global tanpa batas waktu/LRU.
   - Jika menggunakan headless browser (Chromium/Puppeteer), wajib selalu menutup page/browser instance (`await browser.close()` / idle-timeout), jangan tinggalkan proses zombie.
2. **Standard Respon JSON**:
   - Seluruh endpoint **wajib** mengembalikan response JSON konsisten:
     - Sukses: `{ "success": true, "data": ... }` atau `{ "success": true, ...fieldUtama }`
     - Gagal: `{ "success": false, "error": "Pesan error manusiawi", "code": "ERROR_CODE" }`
3. **No Breaking Changes**:
   - Skema output JSON dari endpoint yang sudah dipakai oleh `wabot-go` (misalnya `/api/v1/search`) tidak boleh diubah sembarangan tanpa backward compatibility.
4. **Environment Variables**:
   - Semua variabel penting dibaca dari `process.env` (misal `PORT`, `API_KEY`, `NODE_ENV`).
   - Jangan pernah hardcode API Key atau secret di dalam kode sumber.

---

## 4. Akses Manajemen Server & SFTP / MCP

Server XMPanels dapat dikelola dari laptop lokal menggunakan dua jalur:

### A. Akses File via SFTP
- Setiap server Pterodactyl memiliki port dan kredensial SFTP unik di menu **Settings -> SFTP Details**.
- Server RestAPI dan server wabot-go dapat dihubungkan bersamaan di laptop yang sama:
  - Gunakan FileZilla, WinSCP, atau ekstensi VS Code (**SFTP** / **SSH FS**).
  - Simpan profil koneksi terpisah (misal: profile `xmpanels-wabot` dan `xmpanels-restapi`).

### B. Kontrol Panel via MCP (Model Context Protocol)
- Laptop ini menggunakan konfigurasi MCP di `~/.gemini/config/mcp_config.json`.
- Mendukung koneksi simultan ke 2 server panel Pterodactyl sekaligus dengan memberi nama server unik:
  ```json
  {
    "mcpServers": {
      "pterodactyl-wabot": {
        "command": "npx",
        "args": ["-y", "mcp-remote", "https://mcp.xmpanels.de/sse?server_id=<ID_WABOT>", "--header-file", "<PATH_HEADERS_WABOT>"]
      },
      "pterodactyl-restapi": {
        "command": "npx",
        "args": ["-y", "mcp-remote", "https://mcp.xmpanels.de/sse?server_id=<ID_RESTAPI>", "--header-file", "<PATH_HEADERS_RESTAPI>"]
      }
    }
  }
  ```
  *(Dengan konfigurasi di atas, AI agent dapat mengelola file, start/restart, dan membaca console log dari kedua server secara independen).*

---

## 5. Menjalankan & Memverifikasi Lokal

- Install dependencies: `npm install`
- Jalankan di dev mode: `npm run dev` (atau `node src/server.js`)
- Jalankan test: `npm test`
- Verifikasi endpoint:
  ```bash
  curl -H "X-API-Key: $API_KEY" "http://localhost:3000/api/v1/health"
  curl -H "X-API-Key: $API_KEY" "http://localhost:3000/api/v1/search?q=golang"
  ```
