# Frontend — SIABSENSI (static site)

Situs statis murni: tanpa build step, tanpa rewrites — hanya HTML/CSS/JS + PWA + logo.
Deploy ke host statis mana pun (Vercel / Cloudflare Pages / Netlify / GitHub Pages), Root Directory = folder `frontend` ini.

**Wajib 1 baris:** `js/config.js` → `window.SIABSENSI_API = 'https://URL-BACKEND-ANDA';`
(Backend = komputer sekolah via `scripts/start-siabsensi.bat`, atau Render/VPS — lihat README utama).
Selama backend belum diisi, halaman tampil tetapi login gagal (bukan error 500).

`vercel.json` di folder ini sengaja hanya berisi security headers.
