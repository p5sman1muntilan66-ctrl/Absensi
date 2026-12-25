# SIABSENSI — Absensi Siswa Harian SMA Negeri 1 Muntilan

**Aplikasi lengkap, sudah diuji, sudah tersambung Google Sheets sekolah.**
Paket ini berisi 3 bagian: `frontend/` (tampilan, deploy ke Vercel/host statis mana pun), `backend/` (aplikasi Node.js — satu-satunya bagian yang "hidup"), `apps-script/Code.gs` (jembatan ke Google Spreadsheet — sudah Anda deploy).

> Kenapa 2 tempat deploy? Tidak ada layanan yang menjaring **backend** ini secara gratis 100% tanpa kartu untuk akun ini. Karena itu: frontend cukup di-host statis (gratis selamanya), backend dijalankan di **komputer sekolah** (gratis selamanya, 1 klik) atau **Render** ($0 + verifikasi $1 pre-auth bila diminta).

## ✅ 3 Langkah Pasti Jalan (±15 menit)

### Langkah 1 — Upload ke GitHub & deploy frontend ke Vercel
1. Push folder ini ke repo GitHub Anda.
2. vercel.com → New Project → Import repo → **Root Directory: `frontend`** → Framework preset: **Other** → Build command: **(kosong)** → Deploy.
   - Situs statis murni, tanpa build, tanpa rewrites → **tidak ada yang bisa error 500**.
3. (Alternatif: Cloudflare Pages / Netlify / GitHub Pages — semua gratis; Root Directory = `frontend`, tanpa build command.)

### Langkah 2 — Jalankan backend di komputer sekolah
**Windows:** klik 2× `scripts/start-siabsensi.bat` → akan tampil URL publik `https://xxxx.trycloudflare.com`.
**Linux/macOS:** `bash scripts/start-siabsensi.sh`
(komputer harus hidup & jendela dibiarkan terbuka; selain itu, siswa tidak bisa absen)

### Langkah 3 — Sambungkan frontend ke backend (1 baris)
Buka `frontend/js/config.js` di GitHub → ✏️ → isi:
```js
window.SIABSENSI_API = 'https://xxxx.trycloudflare.com';   // URL dari Langkah 2
```
Commit → Vercel otomatis redeploy → buka `https://<proyek-anda>.vercel.app` → login `admin` / `admin123` → Pengaturan → **Uji Koneksi** (harus hijau ✓).

Selesai. Siswa membuka URL Vercel dari HP masing-masing.

## Kredensial awal (ganti segera)
Admin: `admin` / `admin123` · Contoh siswa: `24251001`–`24251012` / `siswa123`

## Isi paket
- `frontend/` — landing, login, dashboard siswa & admin, PWA, logo sekolah
- `backend/` — API Express (auth scrypt, GPS Haversine + radius, anti absen ganda, waktu server WIB, mirror Google Sheets & Drive)
- `apps-script/Code.gs` — kode yang sudah ditempel di Google Apps Script Anda (backup)
- `scripts/` — start 1-klik backend + tunnel
- `PANDUAN.md` — panduan lengkap (instalasi, Google Sheets/Drive, keamanan, UU PDP)

## Yang TIDAK ikut (aman & sengaja)
`backend/data/db.json` (data siswa + hash password), `secret.key`, `node_modules/`, foto selfie — dibuat otomatis saat pertama jalan. Jangan di-commit (sudah di `.gitignore`).
