# PANDUAN INSTALASI & PENGGUNAAN
## SIABSENSI — Sistem Informasi Absensi Siswa Harian
### SMA Negeri 1 Muntilan

Aplikasi web penuh (bukan sekadar prototype). Database utama tetap Google Spreadsheet milik sekolah; aplikasi menyimpan cache operasional lokal agar tetap responsif dan tidak kehilangan data saat Google lambat/bermasalah. Setiap absensi **langsung dimirror** ke spreadsheet Anda, dan setiap selfie **langsung diunggah** ke folder Google Drive Anda.

---

## 1. Arsitektur

```
Smartphone Siswa / Laptop Admin
        │  HTTPS
        ▼
┌───────────────────────────────┐
│  Aplikasi Web (Node.js+Express)│  ← server.js
│  • Login siswa & admin (scrypt │     hash password, token HMAC 8 jam)
│  • Validasi GPS (Haversine),   │
│    radius & akurasi di SERVER  │
│  • Waktu server Asia/Jakarta   │
│  • Anti absensi ganda          │
│  • Cache data: data/db.json    │
└───────────┬───────────────────┘
            │  POST JSON (+ secret)
            ▼
┌───────────────────────────────┐
│  Google Apps Script Web App    │  ← apps-script/Code.gs (deploy MILIK SEKOLAH)
│  • append/update baris ABSENSI │
│  • upload selfie → Drive       │
│  • export DATA_SISWA (sinkron) │
└───────────┬───────────────────┘
            ▼
 Google Spreadsheet (5 sheet)  +  Folder Google Drive (foto selfie)
```

Spreadsheet target: `https://docs.google.com/spreadsheets/d/1cFC-vgywiOYqXIrI9nKKq476c896ZvMZqtuaHn90OEo/edit`
Folder selfie: `https://drive.google.com/drive/folders/1l7_wqttYz2RuVWsPZyl76qXSCP5K2OYm`

---

## 2. Kebutuhan Sistem

| Komponen | Keterangan |
|---|---|
| Node.js ≥ 18 | `node -v` |
| Browser modern | Chrome/Edge/Android Chrome (deteksi wajah otomatis: Chrome/Edge) |
| HTTPS | **Wajib** agar GPS & kamera diizinkan browser (lihat §4) |
| Akun Google sekolah | Pemilik spreadsheet & folder Drive |
| RAM / CPU | 512 MB RAM cukup; cocok di VPS kecil, Render, Railway, atau PC kantor sekolah |

---

## 3. Struktur & Instalasi (dipisah backend ↔ frontend)

```
absensi/
├── backend/                  # Node.js + Express — DEPLOY KE RENDER/RAILWAY/VPS
│   ├── server.js             #   API: auth, absensi, admin, laporan, mirror Sheets
│   ├── lib/db.js             #   penyimpanan JSON, scrypt, token HMAC, Haversine
│   ├── lib/sheets.js         #   klien Apps Script Web App
│   ├── data/db.json          #   database lokal (TIDAK di-commit — ada di .gitignore)
│   ├── uploads/selfie|logo/  #   selfie lokal & logo unggahan
│   ├── .env.example          #   PORT, CORS_ORIGIN (opsional)
│   └── package.json
├── frontend/                 # Situs statis + PWA — DEPLOY KE VERCEL
│   ├── index.html            #   landing + login (jam WIB real-time, logo sekolah)
│   ├── siswa.html / admin.html
│   ├── css/style.css · js/*.js
│   ├── assets/               #   logo-smanda.png, icon-192/512.png (logo sekolah)
│   ├── manifest.json · sw.js · vercel.json
├── apps-script/Code.gs       # ditempel ke Apps Script spreadsheet sekolah
├── .gitignore                # mengecualikan db.json & secret.key dari GitHub
└── PANDUAN.md
```

### 3.1 Jalankan di komputer (monorepo, satu perintah)
```bash
cd backend
npm install
npm start        # http://localhost:8080
```
Pada mode ini backend otomatis melayani `../frontend` (landing, siswa, admin). Cocok untuk uji coba & server sekolah tunggal.

### 3.2 Push ke GitHub
```bash
cd absensi
git init && git add . && git commit -m "SIABSENSI SMA N 1 Muntilan v1.0"
gh repo create siabsensi --private --source=. --push     # atau buat repo lewat web GitHub lalu push
```
- **Satu repo (monorepo)** direkomendasikan. Alternatif: dua repo terpisah (`absensi-backend`, `absensi-frontend`) — salin folder masing-masing.
- ⚠️ `backend/data/db.json` berisi hash password & data siswa dan `backend/data/secret.key` adalah kunci sesi — keduanya sudah di-gitignore. **Jangan** `git add -f` file tersebut.
- Agar Vercel/Render bisa root-directory berbeda, cukup set **Root Directory** ke `frontend` / `backend` saat impor.

### 3.3 Deploy PRODUKSI — frontend Vercel + backend Render (HTTPS otomatis)
**Langkah A — Backend ke Render.com**
1. render.com → New → **Web Service** → connect repo GitHub.
2. Root Directory: `backend` · Build Command: `npm install` · Start Command: `npm start`
3. Environment (agar integrasi Google langsung aktif saat first run,tanpa menempel kredensial di GitHub):
   | Key | Value |
   |---|---|
   | `SHEETS_WEBAPP_URL` | URL `/exec` Apps Script Anda |
   | `SHEETS_SECRET` | Secret yang sama dengan `SECRET` di `Code.gs` |
   | `SPREADSHEET_ID` | `1cFC-vgywiOYqXIrI9nKKq476c896ZvMZqtuaHn90OEo` |
   | `DRIVE_FOLDER_ID` | `1l7_wqttYz2RuVWsPZyl76qXSCP5K2OYm` |
4. Setelah deploy, catat URL, mis. `https://siabsensi-api.onrender.com`. Uji: `https://siabsensi-api.onrender.com/api/public/sekolah` → harus balas JSON.
   - Disk Render **efemeral**: file selfie lokal bisa hilang saat redeploy — selfie Anda tetap aman di folder Drive Google bila integrasi aktif (§5). Untuk disk permanen, gunakan Railway Volume atau VPS.

**Langkah B — Frontend ke Vercel**
1. Edit `frontend/vercel.json`: ganti `GANTI-URL-BACKEND-ANDA.onrender.com` (2×) → URL backend Anda.
2. vercel.com → Add New → **Project** → Import repo → **Root Directory**: `frontend` → Framework Preset: **Other** → Deploy.
3. Selesai. Buka `https://<proyek>.vercel.app` → HTTPS otomatis; GPS & kamera berfungsi; PWA dapat di-install.
   - Rewrite `/api/*` & `/media/*` membuat frontend memanggil backend tanpa CORS; `/siswa` & `/admin` di-rewrite ke HTML. CSP ketat sudah disetel di `vercel.json`.

**Opsi C: frontend di host lain (bila Vercel meminta kartu/upgrade)**
Vercel Hobby tidak meminta kartu untuk situs statis — bila Anda melihat layar "Add Card / Stripe", tutup saja dan pastikan plan **Hobby (Free)**. Bila tetap mentok, pakai host statis gratis lain (Cloudflare Pages, Netlify, atau Render Static Site): (1) isi `frontend/js/config.js` → `SIABSENSI_API = 'https://<backend-anda>'`; (2) di backend set env `CORS_ORIGIN=https://<url-frontend>`; (3) deploy folder `frontend/` sebagai static site. `vercel.json` rewrites tidak dipakai pada mode ini.

**Alternatif D: semua di satu VPS**
`cd backend && npm install && npm start` di belakang Caddy (`absensi.smandamuntilan.sch.id { reverse_proxy localhost:8080 }`) — sertifikat HTTPS otomatis dari Let's Encrypt. Frontend tidak perlu Vercel.

**Alternatif E: frontend & backend beda origin tanpa rewrites** — set `CORS_ORIGIN=https://<proyek>.vercel.app` di env backend, dan panggil API relatif? Tidak: tanpa rewrites, frontend harus tahu URL backend → gunakan `frontend/js/common.js` ubah konstanta fetch prefix bila dibutuhkan. Rewrites (Langkah B) lebih sederhana dan direkomendasikan.

## 4. Akun Awal (WAJIB diganti)

| Peran | Username | Password awal | Keterangan |
|---|---|---|---|
| Admin (SUPERADMIN) | `admin` | `admin123` | **Ganti segera** setelah login pertama (menu Akun Admin / ganti password di Profil). |
| Contoh siswa | `24251001` … `24251012` | `siswa123` | 12 contoh siswa lintas kelas (X–XII). Hapus/ganti untuk data riil sekolah. |

Reset password siswa: menu **Data Siswa → Reset PW** (password baru ditampilkan sekali).
Lupa password: siswa melapor ke admin/wali kelas → admin klik **Reset PW**. Tidak ada alur "email reset" otomatis karena akun siswa tidak memerlukan email.

---

## 5. Konfigurasi Google Spreadsheet & Drive (inti integrasi)

### 5.1 Siapkan Apps Script
1. Buka spreadsheet target → menu **Ekstensi → Apps Script**.
2. Hapus kode default, tempel **seluruh isi** `apps-script/Code.gs`.
3. Edit dua baris paling atas:
   - `SHEET_ID` — biarkan (sudah terisi ID spreadsheet sekolah).
   - `FOLDER_ID` — biarkan (sudah terisi ID folder Drive sekolah).
   - `SECRET` — **ganti** dengan string rahasia bebas, mis. `smanda-2026-rahasia`. Catat baik-baik.
4. **Deploy → New deployment** → jenis **Web app**:
   - *Execute as*: **Me** (akun yang memiliki spreadsheet)
   - *Who has access*: **Anyone** (diperlukan agar server bisa memanggil tanpa login Google; keamanan dijaga oleh `SECRET`)
5. Klik **Deploy** → izinkan otorisasi → salin URL berakhiran **`/exec`**.

> Setiap kali kode `Code.gs` diubah: **Deploy → Manage deployments → ✏ → Version: New version → Deploy**. URL `/exec` tetap.

### 5.2 Tautkan ke aplikasi
1. Login sebagai admin → menu **Pengaturan** → bagian *Integrasi Google Spreadsheet & Drive*.
2. Tempel URL `/exec` ke **URL Web App Apps Script**.
3. Isi **Secret Key** persis sama dengan `SECRET` di Apps Script.
4. Klik **Inisialisasi Sheet** → 5 sheet dibuat otomatis dengan header:
   - `DATA_SISWA` (ID_SISWA, NIS, NISN, NAMA_LENGKAP, USERNAME, PASSWORD_HASH, KELAS, JURUSAN_KELAS, NOMOR_HP, FOTO_REFERENSI, STATUS_AKUN)
   - `ABSENSI` (21 kolom: ID_ABSENSI, TANGGAL, HARI, NIS, NAMA_SISWA, KELAS, JAM_MASUK, JAM_PULANG, STATUS_KEHADIRAN, KETERANGAN, LATITUDE_MASUK, LONGITUDE_MASUK, AKURASI_GPS_MASUK, JARAK_DARI_SEKOLAH_MASUK, FOTO_SELFIE_MASUK, LATITUDE_PULANG, LONGITUDE_PULANG, AKURASI_GPS_PULANG, JARAK_DARI_SEKOLAH_PULANG, FOTO_SELFIE_PULANG, STATUS_VERIFIKASI)
   - `PENGATURAN` (NAMA_SEKOLAH, LATITUDE_SEKOLAH, LONGITUDE_SEKOLAH, RADIUS_ABSENSI, JAM_MASUK, BATAS_TERLAMBAT, JAM_PULANG, TAHUN_PELAJARAN, SEMESTER)
   - `ADMIN` (ID_ADMIN, USERNAME, PASSWORD_HASH, NAMA_ADMIN, LEVEL_AKSES, STATUS_AKUN)
   - `LOG_AKTIVITAS` (ID_LOG, WAKTU, USERNAME, AKTIVITAS, KETERANGAN, IP_ADDRESS, PERANGKAT)
5. Klik **Uji Koneksi** — harus tampil hijau "Terhubung" beserta nama spreadsheet & folder Drive.
6. Isi data siswa riil: menu **Data Siswa** → **Impor CSV** (kolom: `nis,nisn,nama_lengkap,kelas,jurusan,no_hp,username`), atau isi manual, atau isi sheet `DATA_SISWA` lalu klik **Sinkron Data Siswa dari Sheet**.

### 5.3 Cara kerja sinkronisasi
- Absen masuk → baris **baru** di `ABSENSI` (append; anti-duplikat per NIS+TANGGAL di sisi Apps Script juga).
- Absen pulang → **baris yang sama diperbarui** (JAM_PULANG + kolom GPS/selfie pulang). Jika baris masuk tidak ditemukan, dibuat baris baru dengan catatan `PULANG SAJA`.
- Selfie → diunggah ke folder Drive; URL `https://drive.google.com/uc?export=view&id=…` disimpan ke kolom `FOTO_SELFIE_MASUK/PULANG`.
- Kegagalan sinkron **tidak membatalkan** absensi — tersimpan lokal, status "Gagal sinkron" ditampilkan ke siswa & tercatat di log. Cukup perbaiki koneksi lalu data baru akan tersinkron; data lama bisa ditulis ulang manual dari `data/db.json`.

### 5.4 Privasi foto selfie
File Drive disetel "Anyone with link — View" agar guru/admin dapat membuka foto dari aplikasi tanpa login Google. Tautan tidak terindex publik, namun **siapa pun yang memegang tautan dapat melihat**. Untuk privasi lebih ketat, ubah di `Code.gs`: `DriveApp.Access.ANYONE_WITH_LINK` → `DriveApp.Access.PRIVATE` dan bagikan folder Drive hanya ke akun admin sekolah (aplikasi tetap menyimpan file; pratinjau di aplikasi hanya untuk admin/pemilik).

---

## 6. Pengaturan GPS Sekolah (wajib dikalibrasi)

Menu **Pengaturan → Titik Lokasi & Radius**:
1. Berdirilah di titik utama sekolah (mis. gerbang utama).
2. Klik **"Ambil titik lokasi saya"** (browser akan minta izin GPS) → Latitude/Longitude/Akurasi terisi otomatis.
3. Atur **Radius Absensi** (mis. 100 m) dan **Batas Akurasi GPS** (mis. 150 m).
4. Klik **Simpan Pengaturan**. Klik **Lihat di peta ↗** untuk cek posisi di OpenStreetMap.

Validasi server (tidak bisa diakali dari perangkat): koordinat harus valid, akurasi ≤ batas, jarak Haversine ≤ radius, dan waktu dari server (WIB) — bukan jam HP siswa. Lokasi palsu (mock GPS) **tidak bisa dijamin terdeteksi** hanya dengan Geolocation API browser; laporkan anomali (jarak konsisten ~0 dengan akurasi 0, pola waktu yang mustahil) lewat **Log Aktivitas**.

---

## 7. Jam Absensi & Status Kehadiran

Default (dapat diubah di Pengaturan):

| Parameter | Default | Efek |
|---|---|---|
| Absen Masuk dibuka | 06:00 | Sebelum ini absensi ditolak |
| Batas Tepat Waktu | 07:15 | > jam ini ⇒ status **TERLAMBAT** |
| Absen Masuk ditutup | 12:00 | Setelah ini absen masuk ditolak |
| Absen Pulang dibuka | 12:00 | Sebelum ini absen pulang ditolak |
| Absen Pulang ditutup | 19:00 | Setelah ini ditolak |

Status lain: **IZIN / SAKIT / DINAS SEKOLAH / ALPA** ditetapkan admin dari menu **Monitoring Live** (dropdown status per baris) atau laporan. Tombol **"Tandai ALPA massal"** di menu Laporan membuat catatan ALPA untuk semua siswa aktif tanpa catatan pada tanggal akhir periode terpilih (Minggu & hari libur dilewati).

**Hari libur** dikelola di Pengaturan → Hari Libur; pada hari itu tombol absensi siswa dinonaktifkan otomatis.

---

## 8. PWA — Pasang di Smartphone

**Android (Chrome):** buka URL sekolah → menu ⋮ → **Add to Home screen / Install app** → ikon S manda muncul; berjalan seperti aplikasi native (standalone).
**iPhone (Safari):** Share → **Add to Home Screen**.
GPS & kamera tetap memerlukan HTTPS + izin lokasi/kamera sekali saja.

---

## 9. Checklist Pengujian End-to-End (login → tersimpan di Sheets)

1. Jalankan backend lalu buka `https://<host>/` → tampil landing (logo, jam WIB berjalan, tanggal).
2. Login `admin` → dashboard admin tampil (statistik + grafik 30 hari + rekap per kelas).
3. Pengaturan: Uji Koneksi Sheets = hijau → Inisialisasi Sheet → cek 5 sheet terbentuk di spreadsheet.
4. Data Siswa: tambah siswa baru / impor CSV → muncul di daftar.
5. Login sebagai siswa (tab Incognito) → dashboard siswa tampil (nama, NIS, tombol ABSEN MASUK aktif).
6. ABSEN MASUK → izinkan GPS → harus menampilkan jarak & radius → lanjut selfie (kamera depan) → ambil foto → **Kirim Absensi**.
7. Notifikasi "Absen masuk berhasil disimpan" + status berubah jadi HADIR/TERLAMBAT.
8. Cek spreadsheet → `ABSENSI` baris baru terisi (jam server WIB, lat/lng, akurasi, jarak, link foto). Klik link foto → selfie tampil.
9. Cek `LOG_AKTIVITAS` → ada entri ABSEN_MASUK.
10. Tekan ABSEN MASUK lagi → **ditolak** ("Anda sudah absen masuk hari ini").
11. ABSEN PULANG setelah jam pulang dibuka → baris yang sama ter-update JAM_PULANG (bukan baris baru).
12. Monitoring Live (admin) → klik foto → tampil selfie; klik "Peta ↗" → lokasi OpenStreetMap benar; ubah status via dropdown → tersimpan.
13. Laporan → pilih periode → **Unduh CSV** (terbuka di Excel) dan **Cetak / PDF** (kop sekolah + tabel rekap).
14. Siswa logout → login admin → siswa tidak bisa membuka `/admin` (403/redirect). 

---

## 10. Keamanan & Pelindungan Data Pribadi (UU PDP No. 27/2022)

- Password: **scrypt** + salt acak, tidak pernah disimpan/ditampilkan plaintext.
- Sesi: token HMAC-SHA256, kedaluwarsa 8 jam, logout manual + redirect otomatis saat 401.
- Otorisasi berbasis peran: siswa hanya mengakses datanya sendiri; `/api/admin/*` menolak token siswa; foto selfie hanya admin atau pemiliknya (via `/media/selfie/...` dengan token).
- Validasi server: koordinat, akurasi, radius, jam, enum status, ukuran foto; rate-limit login (20/5 mnt), absensi (30/mnt), ganti password (10/10 mnt).
- Waktu 100% server (Asia/Jakarta); absensi ganda dicegah di aplikasi **dan** di Apps Script.
- Header keamanan: CSP, X-Content-Type-Options, Referrer-Policy, Permissions-Policy.
- **UU PDP**: data selfie & lokasi hanya untuk absensi; akses dibatasi peran; admin menetapkan retensi (disarankan hapus selfie > 1 tahun ajaran via Apps Script terjadwal); siswa berhak meminta koreksi data melalui wali kelas/admin. Jangan membagikan tautan foto selfie keluar sekolah.

**Keterbatasan jujur (penting diketahui):**
- Selfie = deteksi wajah & kualitas foto, **bukan** verifikasi biometrik identitas. Aplikasi Chrome dapat mendeteksi "1 wajah, cahaya cukup"; memastikan "ini benar-benar siswa pemilik akun" memerlukan face recognition sisi server (mis. model di VPS atau layanan biometrik) + liveness detection. Lampirkan proses verifikasi manual oleh wali kelas untuk kasus sengketa.
- Geolocation API browser **bukan anti-spoofing mutlak**: mock GPS dapat memalsukan koordinat di perangkat tertentu. Mitigasi: akurasi wajib wajar, radius ketat, audit log, dan verifikasi visual selfie.
- `FaceDetector` hanya ada di Chrome/Edge Android & desktop. Di browser lain, pemeriksaan wajah otomatis nonaktif & alur tetap berjalan dengan pemeriksaan pencahayaan + kamera langsung.

---

## 11. Struktur Berkas (ringkas)
```
backend/server.js  → semua endpoint API (auth, siswa, admin, laporan, pengaturan)
backend/lib/       → db.js (JSON store, kripto, Haversine, seed) · sheets.js (klien Apps Script)
frontend/          → UI (landing, dashboard siswa, panel admin) + PWA + logo
apps-script/       → Code.gs (jembatan ke Google Spreadsheet & Drive)
backend/data/db.json → database lokal (hash password scrypt) — JANGAN dibagikan
```
**Backup:** salin `backend/data/db.json` + folder `uploads/` secara berkala.

## 12. Troubleshooting

| Gejala | Penyebab & Solusi |
|---|---|
| Tombol login berputar terus | Server mati / salah URL → cek `npm start` & firewall |
| GPS "Izin ditolak" | Aktifkan Location untuk situs (ikon gembok di address bar), lalu ulangi |
| Akurasi terus > 150 m | Aktifkan "Lokasi akurat/High accuracy" di HP; keluar gedung; ulangi |
| "Di luar radius" padahal di sekolah | Titik sekolah belum dikalibrasi → Pengaturan → Ambil titik saya (di depan gerbang) |
| Uji Koneksi merah | URL bukan `/exec`, lupa redeploy versi baru, atau SECRET beda → samakan keduanya |
| Foto tidak tampil | Folder Drive FOLDER_ID salah / tidak ada akses → `ping` akan menampilkannya |
| 403 saat buka /admin | Wajar bagi siswa; gunakan akun admin |
| "Sudah absen masuk" tapi keliru | Admin → Monitoring → ubah status/keterangan baris ybs |
