# PANDUAN SINGKAT (versi 100% Google)

Daftar lengkap & terbaru ada di **README.md**. Versi ringkas:

1. **Google Sheets → Extensions/Ekstensi → Apps Script** → hapus kode lama → tempel **SELURUH** `apps-script/Code.gs` → Save.
2. **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**
   (pertama kali: New deployment → Web app → Execute as: Me, Who has access: Anyone)
   URL `/exec` TIDAK BERUBAH.
3. **GitHub** → **Add file → Upload files** → seret seluruh isi hasil extract ZIP → **Commit**.
   (config.js SUDAH terisi URL /exec Anda — tidak perlu edit apa pun.)
4. Buka URL Vercel → login `admin` / `admin123` → **ganti password segera**.

Selesai. Tidak perlu Node.js, kartu, atau komputer sekolah menyala.
Uji koneksi: menu **Pengaturan → Uji Koneksi** → harus "Koneksi Google berhasil."
