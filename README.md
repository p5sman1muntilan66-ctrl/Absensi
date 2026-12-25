# SIABSENSI — Sistem Informasi Absensi Siswa Harian
### SMA NEGERI 1 MUNTILAN

Absensi harian siswa: login, **GPS geofence** (haversine, radius & toleransi akurasi), **selfie dari kamera**,
server timestamp Asia/Jakarta, satu absen masuk + satu absen pulang per hari, status
HADIR / TERLAMBAT / IZIN / SAKIT / ALPA / DINAS SEKOLAH, rekap & laporan, dashboard admin —
**100% Google, gratis, tanpa kartu, tanpa server, tanpa komputer yang harus menyala.**

Arsitektur: **Google Sheets** = database · **Google Drive** = foto selfie · **Google Apps Script** = backend
· **Vercel** = frontend statis (gratis).

## 3 LANGKAH DEPLOY (±10 menit)

### Langkah 1 — Pasang "mesin" di Google (sekali saja)
1. Buka Google Spreadsheet **"Master Absensi"** (milik akun Google sekolah).
2. Menu **Extensions / Ekstensi → Apps Script**.
3. Hapus seluruh isi kode lama → tempel **SELURUH** isi file **`apps-script/Code.gs`** dari paket ini → klik **Save** (ikon disket).
   - Pertama kali biasanya muncul dialog izin: pilih akun sekolah → **Advanced** → **Go to SIABSENSI (unsafe)** → **Allow**. Ini normal untuk skrip buatan sendiri.
4. Klik **Deploy → Manage deployments** → ikon **pensil** ✏️ → **Version: New version** → **Deploy**.
   - (Kalau belum pernah deploy sama sekali: **Deploy → New deployment → Web app** → *Execute as*: **Me**, *Who has access*: **Anyone** → **Deploy**.)
5. URL `/exec` yang tampil dibiarkan apa adanya — dengan cara ini URL-nya **TIDAK BERUBAH**.

### Langkah 2 — Upload ulang isi paket ke GitHub
`frontend/js/config.js` **sudah terisi URL /exec Anda** — tidak perlu edit apa pun.
1. **Extract** `siabsensi-sma1muntilan.zip`.
2. Buka repo GitHub → **Add file → Upload files**.
3. Seret **seluruh isi folder hasil extract** (folder `frontend/`, folder `apps-script/`, `README.md`, `PANDUAN.md`) ke halaman upload → tulis pesan `update` → **Commit changes**.
4. Vercel deploy ulang otomatis ±1–2 menit.

### Langkah 3 — Pakai
Buka URL Vercel di browser HP/laptop → login **`admin` / `admin123`** (atau akun admin Anda di sheet) →
segera **ganti password** (profil/Ganti Password) → coba halaman siswa (username siswa = **NIS**).

Uji cepat dari menu **Pengaturan → Uji Koneksi** (harus: "Koneksi Google berhasil").

## ISI PAKET
```
frontend/            → situs statis (deploy ke Vercel, Root Directory: frontend)
apps-script/Code.gs  → backend — tempel ke Apps Script (LANGKAH 1)
apps-script/Code.gs.v1-backup → versi lama, JANGAN ditempel
```
Folder `backend/` dan `scripts/` (Node.js) **sudah tidak dipakai lagi** — boleh dibiarkan, boleh dihapus dari repo. Static site tidak terpengaruh.

## YANG TIDAK PERLU LAGI
Node.js, npm, `start-siabsensi.bat`, Cloudflare Tunnel, server di komputer sekolah, kartu kredit — semuanya tidak diperlukan. Data tetap di Google Sheets/Drive milik sekolah.

## JUJUR SOAL BATASAN
- Sesi login berlaku maks. ±6 jam (batas CacheService Google) — siswa cukup login 1× per sesi.
- Rate-limit & keamanan sesi bersifat *best-effort* (serverless); untuk sekolah ini sudah memadai.
- Foto selfie disimpan di Drive dengan link "siapa pun yang tahu link bisa melihat" — URL file tidak dapat ditebak; tetap jangan bagikan link foto.
- Quota gratis Apps Script ≈ 90 menit eksekusi/hari — jauh di atas kebutuhan absensi harian sekolah.
- Foto selfie maks. 4 MB (frontend sudah kompres otomatis).
- GPS & kamera hanya aktif di **HTTPS** (URL Vercel memakai HTTPS ✓).
- Ubah data siswa massal: Impor CSV di menu **Data Siswa**; ekspor CSV/Excel tersedia di menu yang sama dan Laporan.

## PASSWORD
- Sheet `DATA_SISWA` / `ADMIN` kolom PASSWORD_HASH: nilai lama (plain text atau sha256) tetap bisa login;
  setiap reset/ganti password otomatis menjadi sha256+salt.
- Akun awal: admin `admin123` — **ganti segera** setelah live. Siswa baru default `siswa123` (bisa diganti saat menambah/impor).

## SKEMA SHEET (sudah ada, jangan diubah header-nya)
DATA_SISWA · ABSENSI · PENGATURAN · ADMIN · LOG_AKTIVITAS — detail kolom ada di `apps-script/Code.gs`.

## UU PDP
Data pribadi siswa hanya untuk kepentingan sekolah; selfie hanya untuk pihak berwenang sekolah; jangan membagikan link foto di luar kepentingan dinas. GPS dipakai sebatas verifikasi kehadiran dan tidak untuk pelacakan di luar jam sekolah.
