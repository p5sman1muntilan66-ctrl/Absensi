# frontend/
Situs statis — tanpa build, tanpa dependency. Root Directory Vercel: `frontend` (Framework preset **Other**, Build command **kosong**).

SATU-SATUNYA baris yang perlu diisi: `frontend/js/config.js` → `window.SIABSENSI_API` = URL `/exec` Google Apps Script (Langkah 1 & 2 di README root).

`vercel.json` sengaja hanya berisi security headers (tidak ada rewrites).
