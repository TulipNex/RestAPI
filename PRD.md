# Product Requirements Document (PRD)
## Project Name: Flora Gateway API (Multi-Service REST API)
**Target Location:** `D:\DevProject\RestAPI`  
**Host Target:** XMPanels (Pterodactyl Environment)  
**Primary Consumer:** Flora WhatsApp Bot (`wabot-go`) & AI Agents  
**Runtime:** Node.js (v22+ LTS) with Fastify / Express  
**Date:** November 2026  
**Status:** Draft / Approved for Development  

---

## 1. Executive Summary & Objective

Proyek ini bertujuan untuk membangun sebuah layanan **REST API serbaguna (Centralized Gateway)** yang di-host secara mandiri pada infrastruktur panel XMPanels. API ini berfungsi sebagai *offloader* komputasi dan penyedia layanan eksternal untuk bot WhatsApp (`wabot-go`) dan berbagai AI tools lainnya, sehingga:
1. Bot WhatsApp utama tetap beroperasi ringan tanpa beban CPU/RAM scraping dan browser automation.
2. Menyediakan kemampuan pencarian web (*web search*) dan ekstraksi konten (*web reader*) yang 100% mandiri, bebas kuota bulanan, dan tanpa kewajiban kartu kredit.
3. Menjadi fondasi modular yang dapat diperluas untuk tugas-tugas masa depan (misalnya: file conversion, media processing, proxy gateway, AI tool bridge, dan webhook automation).

---

## 2. System Architecture & Tech Stack

```
+-------------------------------------------------------------+
|                WhatsApp Bot / Flora Agent (wabot-go)        |
+-------------------------------------------------------------+
                               |
                               | HTTPS Request (Bearer / API-Key)
                               v
+-------------------------------------------------------------+
|                   Cloudflared Tunnel / Domain               |
+-------------------------------------------------------------+
                               |
                               v
+-------------------------------------------------------------+
|          XMPanels Container (Pterodactyl Node)             |
|                                                             |
|   +-----------------------------------------------------+   |
|   |                 Fastify / Express API Gateway       |   |
|   |         (Rate Limiting, Auth Guard, Router)         |   |
|   +-----------------------------------------------------+   |
|           |                       |                 |       |
|           v                       v                 v       |
|    [Search Service]        [Reader Service]   [Future Tasks]|
|   (DuckDuckGo / Google)   (Readability / DOM) (Media / OCR) |
|           |                       |                 |       |
|           v                       v                 v       |
|     Cheerio / HTTP       Puppeteer / Chromium   FFmpeg / AI |
+-------------------------------------------------------------+
```

### 2.1 Tech Stack Justification
* **Runtime:** Node.js (LTS v22+)
  * *Alasan:* Ekosistem terlengkap untuk web scraping, DOM parsing, dan otomasi browser (`cheerio`, `@mozilla/readability`, `puppeteer-core`).
* **Web Framework:** **Fastify** (atau Express ringan)
  * *Alasan:* Fastify memiliki throughput tinggi (low-overhead), schema validation bawaan via JSON-Schema, dan sangat hemat memory.
* **Network & Ingress:** Cloudflared Tunnel
  * *Alasan:* Mendapatkan domain HTTPS publik gratis tanpa perlu port forwarding atau IP publik dedicated di Pterodactyl.
* **Process Manager:** Built-in Pterodactyl / PM2
  * *Alasan:* Auto-restart saat crash atau server panel restart.

---

## 3. Core Features & Endpoints (Phase 1)

### 3.1 Authentication & Security
* Setiap request yang masuk **wajib** menyertakan header proteksi:
  * `X-API-Key: <SECRET_KEY>` atau `Authorization: Bearer <SECRET_KEY>`
* Request tanpa token yang valid akan langsung ditolak dengan status HTTP `401 Unauthorized`.
* Rate limiting per menit untuk mencegah loop tak terbatas dari bot AI.

---

### 3.2 Service: Web Search (`/api/v1/search`)
Menyediakan hasil pencarian web real-time yang sudah dibersihkan khusus untuk konsumsi LLM / Flora Agent.

* **Method:** `GET` / `POST`
* **Query Parameters:**
  * `q` (string, required): Kata kunci pencarian.
  * `limit` (number, optional, default: 5, max: 10): Jumlah hasil yang dikembalikan.
  * `engine` (string, optional, default: `auto`): Pilihan engine (`duckduckgo`, `google_lite`).
* **Response Output:**
  ```json
  {
    "success": true,
    "engine": "duckduckgo",
    "query": "berita terkini gempa hari ini",
    "count": 3,
    "results": [
      {
        "title": "BMKG: Gempa Magnitudo 5.2 Guncang...",
        "url": "https://news.example.com/gempa-hari-ini",
        "snippet": "Badan Meteorologi Klimatologi dan Geofisika mencatat gempa bumi berkekuatan...",
        "publishedDate": "2026-11-20"
      }
    ]
  }
  ```

---

### 3.3 Service: Web Reader / Clean Article (`/api/v1/reader`)
Mengekstrak isi konten artikel web dan membuang iklan, navigasi, popup banner, dan skrip pelacak. Mengembalikan konten bersih dalam format Markdown agar hemat token LLM.

* **Method:** `GET` / `POST`
* **Query Parameters / Body:**
  * `url` (string, required): Tautan halaman web yang ingin dibaca.
  * `format` (string, optional, default: `markdown`): `markdown` atau `text`.
* **Mechanism:**
  * HTTP GET request menggunakan user-agent browser umum.
  * Jika halaman membutuhkan rendering JavaScript (SPA), fallback ke Puppeteer-Core / Chromium yang sudah terpasang di XMPanels.
  * Parsing artikel menggunakan `@mozilla/readability` dan konversi ke Markdown via `turndown`.
* **Response Output:**
  ```json
  {
    "success": true,
    "title": "Judul Artikel Web",
    "byline": "Nama Penulis",
    "siteName": "Kompas.com",
    "contentMarkdown": "Isi artikel lengkap yang sudah dibersihkan dalam bentuk teks terstruktur...",
    "length": 1420
  }
  ```

---

### 3.4 Service: Health & System Diagnostics (`/api/v1/health`)
* **Method:** `GET`
* **Tujuan:** Monitoring uptime, status alokasi RAM, load average container, dan ketersediaan Chromium.

---

## 4. Roadmap & Future Expansion (Phase 2 & Beyond)

Struktur REST API dirancang modular (`routes/` dan `services/`) agar dapat ditambahkan endpoint tugas-tugas lainnya:

1. **Media & Document Tasks:**
   * `/api/v1/media/transcode`: Transcode audio/video via FFmpeg bawaan panel.
   * `/api/v1/media/ytdl`: Ekstraksi media via `yt-dlp` terpasang.
   * `/api/v1/ocr`: Ekstraksi teks dari gambar (Tesseract / OCR).
2. **Browser Automation Tasks:**
   * `/api/v1/browser/screenshot`: Ambil screenshot halaman web tertentu.
   * `/api/v1/browser/exec`: Menjalankan automasi form/interaksi dinamis berbasis Puppeteer.
3. **AI Utility Proxy:**
   * Proxy request AI jika gateway lokal mengalami limitasi geolokasi atau pembatasan IP.

---

## 5. Non-Functional Requirements & Resource Budget

1. **Alokasi Sumber Daya XMPanels:**
   * Target batas RAM: **≤ 150 MB** saat mode HTTP parser biasa (tanpa browser aktif).
   * Target batas RAM saat Chromium aktif: **≤ 400 MB** (browser harus di-*terminate* otomatis setelah tugas selesai via pool/idle-killer).
2. **Error Handling & Resiliency:**
   * Fail-safe JSON response: Setiap error selalu mengembalikan format `{ success: false, error: "Pesan error jelas" }`.
   * Timeout proteksi: Maksimal 15 detik untuk search, 30 detik untuk reader.
3. **Log & Telemetry:**
   * Menggunakan logger terstruktur (`pino`) agar mudah dimonitor di Console Pterodactyl.

---

## 6. Project Directory Layout

Direktori proyek di `D:\DevProject\RestAPI`:

```text
D:\DevProject\RestAPI\
├── PRD.md                 # Dokumen spesifikasi kebutuhan produk (berkas ini)
├── README.md              # Petunjuk instalasi, env, dan panduan upload ke XMPanels
├── package.json           # Dependensi Node.js (Fastify, Cheerio, Readability, dsb.)
├── .env.example           # Contoh variabel lingkungan (PORT, API_KEY, dll.)
├── src/
│   ├── server.js          # Entry point server HTTP & registrasi plugin
│   ├── config.js          # Pengelola environment variable
│   ├── middleware/
│   │   ├── auth.js        # Validasi API Key
│   │   └── errorHandler.js# Centralized error handler
│   ├── routes/
│   │   ├── health.js      # Endpoint /api/v1/health
│   │   ├── search.js      # Endpoint /api/v1/search
│   │   └── reader.js      # Endpoint /api/v1/reader
│   └── services/
│       ├── searchService.js # Logika scraping DuckDuckGo/Google
│       └── readerService.js # Logika pembersihan HTML ke Markdown
```

---

## 7. Next Steps & Implementation Plan

1. **Setup File Struktur Dasar**: Buat berkas `package.json`, konfigurasi, dan kerangka server di `D:\DevProject\RestAPI`.
2. **Implementasi Service Search & Reader**: Tulis logika parser DuckDuckGo (HTML) dan Readability extractor.
3. **Pengujian Lokal**: Jalankan server di lokal untuk verifikasi response JSON dan autentikasi.
4. **Deploy ke XMPanels**: Panduan upload berkas ke File Manager Pterodactyl dan menghubungkan dengan bot WhatsApp `wabot-go`.
