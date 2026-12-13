# Flora Gateway API

Layanan REST API mikro terpusat (*offloader service*) untuk bot WhatsApp (`wabot-go`) dan berbagai AI agents, yang dirancang untuk di-deploy pada platform hosting Pterodactyl (**XMPanels**).

---

## Layanan Utama (Fase 1)
1. **Web Search (`/api/v1/search`)**: Pencarian web multi-engine (DuckDuckGo HTML scraper & Google Lite) tanpa API key berbayar dan tanpa batas kuota kartu kredit.
2. **Web Reader (`/api/v1/reader`)**: Ekstraktor konten artikel web bersih (menghapus iklan dan elemen pelacak) lalu mengonversinya ke format Markdown yang ramah token LLM.
3. **Health Check (`/api/v1/health`)**: Pemantau uptime dan alokasi memori container.

## Layanan Tambahan
- **TikTok Viewer (`/api/v1/tiktok-viewer`)**: Profil, posts, stories, dan reposts TikTok publik via tik.ninja tanpa login, plus proxy unduhan video/audio (`/tiktok-viewer/download`).
- **Downloader (`/api/v1/download`)**: Ekstraksi media YouTube, TikTok, Instagram, Facebook, X, Pinterest, Threads, Spotify, dan stock photo.
- **TikTok Search (`/api/v1/search/tiktok`)**: Pencarian video TikTok via browser scraper (Chromium).

---

## Panduan Dokumen untuk Developer & AI Agent
Jika Anda bekerja di repository ini, berikut adalah dokumen penting yang menjadi rujukan:
- **[AGENTS.md](file:///D:/DevProject/RestAPI/AGENTS.md)**: Aturan pengembangan, batasan memori panel Pterodactyl, format response JSON, dan panduan setup SFTP & MCP ganda.
- **[PRD.md](file:///D:/DevProject/RestAPI/PRD.md)**: Product Requirements Document lengkap mencakup arsitektur, spesifikasi endpoint, skema data, dan batasan sistem.
- **[ROADMAP.md](file:///D:/DevProject/RestAPI/ROADMAP.md)**: Task tracker, status checklist implementasi, dan catatan transisi antar-agent (*continuity notes*).

---

## Konfigurasi Cepat

1. Salin template variabel lingkungan:
   ```bash
   cp .env.example .env
   ```
2. Pasang dependensi:
   ```bash
   npm install
   ```
3. Jalankan server:
   ```bash
   npm run dev    # Mode pengembangan
   npm start      # Mode produksi
   ```
