# Backend — SIABSENSI API (Node.js + Express)

## Menjalankan
```bash
npm install
npm start        # http://localhost:8080  (PORT dapat diubah lewat env)
npm run dev      # --watch auto-reload
```
Development lokal: frontend di `../frontend` disajikan otomatis (monorepo). Pada deploy split, backend murni API.

## Variabel lingkungan (lihat .env.example)
| Env | Default | Keterangan |
|---|---|---|
| `PORT` | `8080` | Diisi otomatis oleh Render/Railway |
| `SHEETS_WEBAPP_URL` | _(kosong)_ | URL `/exec` Apps Script — dibaca saat first run → integrasi Google langsung aktif tanpa masuk menu Pengaturan |
| `SHEETS_SECRET` | _(kosong)_ | Secret yang sama dengan `SECRET` di `Code.gs` |
| `SPREADSHEET_ID` | ID spreadsheet sekolah | Bisa diubah bila pindah spreadsheet |
| `DRIVE_FOLDER_ID` | ID folder Drive `ABSENSI` | Bisa diubah bila pindah folder |
| `CORS_ORIGIN` | _(kosong)_ | Daftar origin dipisah koma, HANYA jika frontend memanggil backend lintas origin. Dengan `vercel.json` rewrites, tidak diperlukan. |

Semua nilai di atas juga bisa diubah kapan pun lewat **menu Pengaturan** di aplikasi (disimpan di `data/db.json`, bukan di kode/GitHub). File `.env` untuk pengembangan lokal juga dimuat otomatis.

## Data & privasi
- `data/db.json` (database lokal + hash password scrypt) dan `data/secret.key` (kunci token HMAC) **tidak boleh di-commit** — sudah masuk `.gitignore`.
- Hapus `data/db.json` untuk reset ke data contoh; 12 siswa contoh dibuat ulang otomatis saat first run.
- Selfie lokal: `uploads/selfie/` (fallback jika Google Drive gagal). Pada hosting dengan disk efemeral (Render free), andalkan mirror Drive (Menu → Pengaturan → Uji Koneksi).

## Google Sheets
Backend memanggil Apps Script Web App sekolah (`apps-script/Code.gs`) memakai `SECRET` yang sama. Tanpa konfigurasi, aplikasi berjalan mode lokal penuh. Lihat `PANDUAN.md` §5.
