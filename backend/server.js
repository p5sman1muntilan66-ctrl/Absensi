/**
 * server.js — Backend SIA SMA Negeri 1 Muntilan
 * Express + Google Sheets (via Apps Script). Waktu server Asia/Jakarta.
 */
import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '..', 'frontend');   // ada saat monorepo / dev lokal
const BACKEND_DIR = __dirname;
const LOGO_DIR = path.join(BACKEND_DIR, 'uploads', 'logo');

/* Muat .env lokal bila ada (parser sederhana, tanpa dependency).
   Di Render/Railway, environment variable diisi lewat dashboard — file .env tidak diperlukan. */
(function loadDotEnv() {
  try {
    const envPath = path.join(BACKEND_DIR, '.env');
    if (!fs.existsSync(envPath)) return;
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const idx = line.indexOf('=');
      const key = line.slice(0, idx).trim();
      let val = line.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      if (key && process.env[key] === undefined) process.env[key] = val;
    }
  } catch { /* abaikan .env yang rusak */ }
})();
import {
  loadDb, saveDb, hashPassword, verifyPassword, signToken, verifyToken,
  haversineMeters, jakartaParts, hariIdDate, jamInt, logActivity, randomId
} from './lib/db.js';
import { testConnection, uploadSelfieToDrive, pushAbsenMasuk, pushAbsenPulang, syncStudentsFromSheet, initSheets } from './lib/sheets.js';

const app = express();
const PORT = process.env.PORT || 8080;
const SELFIE_DIR = path.join(BACKEND_DIR, 'uploads', 'selfie');
if (!fs.existsSync(SELFIE_DIR)) fs.mkdirSync(SELFIE_DIR, { recursive: true });

/* ---------- middleware dasar ---------- */
app.disable('x-powered-by');
app.set('trust proxy', true);

// Security headers (tanpa dependency eksternal)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "frame-src https://www.openstreetmap.org https://maps.google.com https://www.google.com",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'"
  ].join('; '));
  next();
});

// CORS opsional — isi env CORS_ORIGIN (boleh dipisah koma) bila frontend memanggil backend lintas origin.
// Dengan vercel.json rewrites (/api & /media → backend), CORS TIDAK diperlukan.
const CORS_ORIGINS = (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
if (CORS_ORIGINS.length) {
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && CORS_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
}

app.use(express.json({ limit: '12mb' })); // foto selfie base64

// Rate limiter sederhana (in-memory)
const buckets = new Map();
function rateLimit(key, limit, windowMs) {
  return (req, res, next) => {
    const k = key + ':' + (req.ip || 'unknown');
    const now = Date.now();
    let b = buckets.get(k);
    if (!b || now - b.start > windowMs) { b = { start: now, count: 0 }; buckets.set(k, b); }
    b.count++;
    if (b.count > limit) return res.status(429).json({ ok: false, message: 'Terlalu banyak percobaan. Coba lagi beberapa menit.' });
    next();
  };
}

/* ---------- helpers ---------- */
const ok = (res, data = {}) => res.json({ ok: true, ...data });
const fail = (res, status, message, extra = {}) => res.status(status).json({ ok: false, message, ...extra });
const isNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const safeUser = u => ({ id: u.idSiswa || u.idAdmin, nis: u.nis || null, nisn: u.nisn || null, nama: u.namaLengkap || u.namaAdmin, username: u.username, kelas: u.kelas || null, jurusan: u.jurusan || null, noHp: u.noHp || null, fotoReferensi: u.fotoReferensi || null, role: u.idAdmin ? 'admin' : 'siswa', levelAkses: u.levelAkses || null });

function auth(requiredRole = null) {
  return (req, res, next) => {
    const hdr = req.headers.authorization || '';
    const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : (req.query.token || null);
    const payload = token ? verifyToken(token) : null;
    if (!payload) return fail(res, 401, 'Sesi berakhir. Silakan login kembali.');
    req.user = payload;
    if (requiredRole && payload.role !== requiredRole) return fail(res, 403, 'Akses ditolak: khusus ' + requiredRole);
    next();
  };
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const toCSV = (headers, rows) => [headers.join(','), ...rows.map(r => r.map(csvEscape).join(','))].join('\r\n');

function getSetting(db) { return db.settings; }
function findSiswaByNis(db, nis) { return db.siswa.find(s => String(s.nis) === String(nis)); }
function todayRecord(db, nis, isoDate) { return db.absensi.find(a => String(a.nis) === String(nis) && a.tanggal === isoDate); }

/* =================================================================
 * API PUBLIK
 * =============================================================== */
app.get('/api/public/sekolah', (req, res) => {
  const s = getSetting(loadDb());
  ok(res, {
    namaSekolah: s.namaSekolah, alamatSekolah: s.alamatSekolah, logoUrl: s.logoUrl,
    tahunPelajaran: s.tahunPelajaran, semester: s.semester
  });
});

app.get('/api/server-time', (req, res) => {
  const p = jakartaParts();
  ok(res, { iso: new Date().toISOString(), tanggal: p.isoDate, hari: p.hari, jam: p.jam, timezone: 'Asia/Jakarta' });
});

/* =================================================================
 * AUTH
 * =============================================================== */
app.post('/api/auth/login', rateLimit('login', 20, 5 * 60 * 1000), (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return fail(res, 400, 'Username dan password wajib diisi.');
  const db = loadDb();
  const uSiswa = db.siswa.find(s => s.username.toLowerCase() === String(username).trim().toLowerCase());
  const uAdmin = db.admin.find(a => a.username.toLowerCase() === String(username).trim().toLowerCase());
  const account = uSiswa || uAdmin;
  if (!account || !verifyPassword(password, account.passwordHash)) {
    logActivity(String(username).slice(0, 40), 'LOGIN_GAGAL', 'Username/password salah', req);
    return fail(res, 401, 'Username atau password salah.');
  }
  if (account.statusAkun !== 'AKTIF') return fail(res, 403, 'Akun Anda nonaktif. Hubungi administrator sekolah.');
  const role = uSiswa ? 'siswa' : 'admin';
  const payload = { sub: uSiswa ? uSiswa.idSiswa : uAdmin.idAdmin, role, username: account.username, nis: uSiswa ? uSiswa.nis : null };
  const token = signToken(payload, 8 * 3600);
  logActivity(account.username, 'LOGIN', role === 'admin' ? 'Login administrator' : 'Login siswa', req);
  ok(res, { token, user: safeUser(account) });
});

app.post('/api/auth/logout', auth(), (req, res) => {
  logActivity(req.user.username, 'LOGOUT', '', req);
  ok(res, { message: 'Berhasil logout.' });
});

app.get('/api/auth/me', auth(), (req, res) => {
  const db = loadDb();
  if (req.user.role === 'siswa') {
    const u = db.siswa.find(s => s.idSiswa === req.user.sub);
    if (!u) return fail(res, 404, 'Akun tidak ditemukan.');
    return ok(res, { user: safeUser(u) });
  }
  const u = db.admin.find(a => a.idAdmin === req.user.sub);
  if (!u) return fail(res, 404, 'Akun tidak ditemukan.');
  ok(res, { user: safeUser(u) });
});

app.post('/api/auth/change-password', auth(), rateLimit('chpass', 10, 10 * 60 * 1000), (req, res) => {
  const { passwordLama, passwordBaru } = req.body || {};
  if (!passwordLama || !passwordBaru) return fail(res, 400, 'Password lama dan password baru wajib diisi.');
  if (String(passwordBaru).length < 6) return fail(res, 400, 'Password baru minimal 6 karakter.');
  if (String(passwordBaru).length > 128) return fail(res, 400, 'Password terlalu panjang.');
  const db = loadDb();
  let account = null;
  if (req.user.role === 'siswa') account = db.siswa.find(s => s.idSiswa === req.user.sub);
  else account = db.admin.find(a => a.idAdmin === req.user.sub);
  if (!account) return fail(res, 404, 'Akun tidak ditemukan.');
  if (!verifyPassword(passwordLama, account.passwordHash)) return fail(res, 401, 'Password lama salah.');
  account.passwordHash = hashPassword(passwordBaru);
  saveDb();
  logActivity(req.user.username, 'UBAH_PASSWORD', 'Password berhasil diubah', req);
  ok(res, { message: 'Password berhasil diubah.' });
});

/* =================================================================
 * HALAMAN SISWA
 * =============================================================== */
function studentRekap(db, nis) {
  const rows = db.absensi.filter(a => String(a.nis) === String(nis));
  const hitung = st => rows.filter(r => r.statusKehadiran === st).length;
  return {
    hadir: hitung('HADIR'), terlambat: hitung('TERLAMBAT'), izin: hitung('IZIN'), sakit: hitung('SAKIT'),
    alpa: hitung('ALPA'), dinas: hitung('DINAS SEKOLAH'), totalHari: rows.length
  };
}

app.get('/api/siswa/dashboard', auth('siswa'), (req, res) => {
  const db = loadDb();
  const u = db.siswa.find(s => s.idSiswa === req.user.sub);
  if (!u) return fail(res, 404, 'Akun tidak ditemukan.');
  const p = jakartaParts();
  const rec = todayRecord(db, u.nis, p.isoDate);
  const holiday = (db.settings.holidays || []).find(h => h.tanggal === p.isoDate);
  ok(res, {
    user: safeUser(u),
    waktu: p,
    hariLibur: holiday || null,
    hariIni: rec || null,
    sudahMasuk: !!(rec && rec.jamMasuk),
    sudahPulang: !!(rec && rec.jamPulang),
    rekap: studentRekap(db, u.nis),
    pengaturan: {
      radiusAbsensi: db.settings.radiusAbsensi,
      akurasiGpsMax: db.settings.akurasiGpsMax,
      latitudeSekolah: db.settings.latitudeSekolah,
      longitudeSekolah: db.settings.longitudeSekolah,
      jamMulaiAbsen: db.settings.jamMulaiAbsen,
      batasTerlambat: db.settings.batasTerlambat,
      akhirAbsenMasuk: db.settings.akhirAbsenMasuk,
      jamMulaiPulang: db.settings.jamMulaiPulang,
      akhirAbsenPulang: db.settings.akhirAbsenPulang
    }
  });
});

app.get('/api/siswa/riwayat', auth('siswa'), (req, res) => {
  const db = loadDb();
  const u = db.siswa.find(s => s.idSiswa === req.user.sub);
  if (!u) return fail(res, 404, 'Akun tidak ditemukan.');
  const limit = Math.min(Number(req.query.limit) || 60, 366);
  const rows = db.absensi
    .filter(a => String(a.nis) === String(u.nis))
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal))
    .slice(0, limit)
    .map(a => ({ ...a, fotoMasuk: a.fotoMasukUrl || a.fotoMasuk || null, fotoPulang: a.fotoPulangUrl || a.fotoPulang || null }));
  ok(res, { rows, rekap: studentRekap(db, u.nis) });
});

/* ---------- endpoint inti: absensi ---------- */
app.post('/api/siswa/absen', auth('siswa'), rateLimit('absen', 30, 60 * 1000), async (req, res) => {
  try {
    const { tipe, latitude, longitude, akurasi, foto } = req.body || {};
    if (!['masuk', 'pulang'].includes(tipe)) return fail(res, 400, 'Tipe absensi tidak valid.');
    if (!isNum(latitude) || !isNum(longitude)) return fail(res, 400, 'Koordinat GPS tidak valid. Izinkan akses lokasi lalu coba lagi.');
    if (!isNum(akurasi)) return fail(res, 400, 'Akurasi GPS tidak terbaca. Pastikan GPS aktif dengan mode akurasi tinggi.');
    const lat = Number(latitude), lng = Number(longitude), acc = Number(akurasi);
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return fail(res, 400, 'Koordinat di luar rentang valid.');
    if (acc < 0 || acc > 5000) return fail(res, 400, 'Akurasi GPS tidak wajar. Pastikan lokasi asli (mode akurasi tinggi).');
    if (!foto || typeof foto !== 'string' || !foto.startsWith('data:image/')) return fail(res, 400, 'Selfie wajib diambil langsung dari kamera.');

    const db = loadDb();
    const s = db.settings;
    const u = db.siswa.find(x => x.idSiswa === req.user.sub);
    if (!u) return fail(res, 404, 'Akun siswa tidak ditemukan.');
    if (u.statusAkun !== 'AKTIF') return fail(res, 403, 'Akun Anda nonaktif. Hubungi administrator.');

    const p = jakartaParts();
    const holiday = (s.holidays || []).find(h => h.tanggal === p.isoDate);
    if (holiday) return fail(res, 403, `Hari ini adalah hari libur (${holiday.keterangan || holiday.tanggal}). Absensi tidak dibuka.`);

    // Validasi akurasi GPS
    if (acc > s.akurasiGpsMax) {
      return fail(res, 422, `Akurasi GPS belum mencukupi (±${Math.round(acc)} m, maksimal ±${s.akurasiGpsMax} m). Pindah ke area terbuka / aktifkan GPS akurasi tinggi.`, { akurasi: acc });
    }

    // Validasi jarak (Haversine, server-side)
    const jarak = haversineMeters(lat, lng, s.latitudeSekolah, s.longitudeSekolah);
    if (jarak > s.radiusAbsensi) {
      logActivity(u.username, 'ABSEN_DITOLAK_JARAK', `Di luar radius: ${Math.round(jarak)} m (maks ${s.radiusAbsensi} m)`, req);
      return fail(res, 403, `Anda berada di luar radius sekolah (${Math.round(jarak)} m dari titik sekolah, maksimal ${s.radiusAbsensi} m). Absensi ditolak.`, { jarak: Math.round(jarak), radius: s.radiusAbsensi });
    }

    const menitSekarang = jamInt(p.jam);
    const idRec = todayRecord(db, u.nis, p.isoDate);

    if (tipe === 'masuk') {
      if (menitSekarang < jamInt(s.jamMulaiAbsen)) return fail(res, 403, `Absen masuk dibuka mulai pukul ${s.jamMulaiAbsen} WIB.`);
      if (menitSekarang > jamInt(s.akhirAbsenMasuk)) return fail(res, 403, `Absen masuk sudah ditutup (batas ${s.akhirAbsenMasuk} WIB).`);
      if (idRec && idRec.jamMasuk) return fail(res, 409, `Anda sudah absen masuk hari ini pukul ${idRec.jamMasuk} WIB.`, { sudahMasuk: true, jamMasuk: idRec.jamMasuk });

      const terlambat = menitSekarang > jamInt(s.batasTerlambat);
      const status = terlambat ? 'TERLAMBAT' : 'HADIR';
      const rec = idRec || {
        id: randomId('ABS'), tanggal: p.isoDate, hari: p.hari, nis: u.nis, namaSiswa: u.namaLengkap, kelas: u.kelas,
        jamMasuk: null, jamPulang: null, statusKehadiran: status, keterangan: '',
        latMasuk: null, lngMasuk: null, akurasiMasuk: null, jarakMasuk: null, fotoMasuk: null,
        latPulang: null, lngPulang: null, akurasiPulang: null, jarakPulang: null, fotoPulang: null,
        statusVerifikasi: 'TERVERIFIKASI'
      };
      rec.jamMasuk = p.jam;
      rec.statusKehadiran = status;
      rec.keterangan = terlambat ? `Terlambat (batas ${s.batasTerlambat} WIB)` : '';
      rec.latMasuk = lat; rec.lngMasuk = lng; rec.akurasiMasuk = Math.round(acc); rec.jarakMasuk = Math.round(jarak);
      rec.statusVerifikasi = 'TERVERIFIKASI';

      // Simpan selfie lokal + coba upload Drive
      const saved = await saveSelfie(foto, `${rec.id}-masuk`);
      rec.fotoMasuk = saved.localUrl;
      if (saved.driveUrl) rec.fotoMasukUrl = saved.driveUrl;
      rec.fotoLokal = saved.localPath;

      if (!idRec) db.absensi.push(rec); else Object.assign(idRec, rec);
      saveDb();
      logActivity(u.username, 'ABSEN_MASUK', `${status} • jarak ${Math.round(jarak)} m • ±${Math.round(acc)} m`, req);
      const sheetResult = await pushAbsenMasuk(rec).catch(e => ({ ok: false, message: String(e) }));
      ok(res, {
        message: 'Absen masuk berhasil disimpan.',
        data: { tanggal: p.isoDate, hari: p.hari, jam: p.jam, status, jarak: Math.round(jarak), akurasi: Math.round(acc), fotoUrl: rec.fotoMasukUrl || rec.fotoMasuk, sinkronSheets: !!sheetResult.ok, sinkronPesan: sheetResult.ok ? 'Tersinkron ke Google Sheets' : (sheetResult.skipped ? 'Mode lokal (Sheets belum dikonfigurasi)' : 'Gagal sinkron Sheets: ' + (sheetResult.message || 'error')) }
      });
      return;
    }

    // ---- ABSEN PULANG ----
    if (menitSekarang < jamInt(s.jamMulaiPulang)) return fail(res, 403, `Absen pulang dibuka mulai pukul ${s.jamMulaiPulang} WIB.`);
    if (menitSekarang > jamInt(s.akhirAbsenPulang)) return fail(res, 403, `Absen pulang sudah ditutup (batas ${s.akhirAbsenPulang} WIB).`);
    if (!idRec || !idRec.jamMasuk) return fail(res, 409, 'Anda belum absen masuk hari ini. Absen pulang hanya bisa dilakukan setelah absen masuk.');
    if (idRec.jamPulang) return fail(res, 409, `Anda sudah absen pulang hari ini pukul ${idRec.jamPulang} WIB.`, { sudahPulang: true, jamPulang: idRec.jamPulang });

    idRec.jamPulang = p.jam;
    idRec.latPulang = lat; idRec.lngPulang = lng; idRec.akurasiPulang = Math.round(acc); idRec.jarakPulang = Math.round(jarak);
    const saved = await saveSelfie(foto, `${idRec.id}-pulang`);
    idRec.fotoPulang = saved.localUrl;
    if (saved.driveUrl) idRec.fotoPulangUrl = saved.driveUrl;
    saveDb();
    logActivity(u.username, 'ABSEN_PULANG', `jarak ${Math.round(jarak)} m • ±${Math.round(acc)} m`, req);
    const sheetResult = await pushAbsenPulang(idRec).catch(e => ({ ok: false, message: String(e) }));
    ok(res, {
      message: 'Absen pulang berhasil disimpan.',
      data: { tanggal: p.isoDate, hari: p.hari, jam: p.jam, status: idRec.statusKehadiran, jarak: Math.round(jarak), akurasi: Math.round(acc), fotoUrl: idRec.fotoPulangUrl || idRec.fotoPulang, sinkronSheets: !!sheetResult.ok, sinkronPesan: sheetResult.ok ? 'Tersinkron ke Google Sheets' : (sheetResult.skipped ? 'Mode lokal (Sheets belum dikonfigurasi)' : 'Gagal sinkron Sheets: ' + (sheetResult.message || 'error')) }
    });
  } catch (e) {
    console.error('ABSEN ERROR', e);
    fail(res, 500, 'Terjadi kesalahan server saat menyimpan absensi.');
  }
});

async function saveSelfie(dataUrl, baseName) {
  const m = /^data:image\/(jpeg|jpg|png);base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error('Format foto tidak valid');
  const ext = m[1] === 'png' ? 'png' : 'jpg';
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) throw new Error('Ukuran foto terlalu besar (maks 4 MB)');
  const filename = `${baseName}-${Date.now()}.${ext}`;
  const localPath = path.join(SELFIE_DIR, filename);
  fs.writeFileSync(localPath, buf);
  const localUrl = `/media/selfie/${filename}`;
  let driveUrl = null;
  try {
    const r = await uploadSelfieToDrive(m[2], filename);
    if (r && r.ok && r.url) driveUrl = r.url;
  } catch { /* biarkan, fallback lokal */ }
  return { localPath, localUrl, driveUrl };
}

/* Selfie hanya untuk admin atau pemiliknya */
app.get('/media/selfie/:file', auth(), (req, res) => {
  const file = path.basename(req.params.file);
  const full = path.join(SELFIE_DIR, file);
  if (!full.startsWith(SELFIE_DIR) || !fs.existsSync(full)) return fail(res, 404, 'Foto tidak ditemukan.');
  if (req.user.role !== 'admin') {
    const db = loadDb();
    const u = db.siswa.find(s => s.idSiswa === req.user.sub);
    const owns = db.absensi.some(a => String(a.nis) === String(u?.nis) && (String(a.fotoMasuk || '').endsWith(file) || String(a.fotoPulang || '').endsWith(file)));
    if (!owns) return fail(res, 403, 'Foto ini bukan milik Anda.');
  }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(full);
});

/* =================================================================
 * ADMIN — STATISTIK & MONITORING
 * =============================================================== */
const STATUS_ENUM = ['HADIR', 'TERLAMBAT', 'IZIN', 'SAKIT', 'ALPA', 'DINAS SEKOLAH'];

app.get('/api/admin/stats', auth('admin'), (req, res) => {
  const db = loadDb();
  const p = jakartaParts();
  const aktif = db.siswa.filter(s => s.statusAkun === 'AKTIF');
  const todayRows = db.absensi.filter(a => a.tanggal === p.isoDate);
  const hitung = st => todayRows.filter(r => r.statusKehadiran === st).length;
  const hadir = hitung('HADIR'), terlambat = hitung('TERLAMBAT'), izin = hitung('IZIN'), sakit = hitung('SAKIT'), alpa = hitung('ALPA'), dinas = hitung('DINAS SEKOLAH');
  const belum = Math.max(0, aktif.length - todayRows.length);
  const sudahPulang = todayRows.filter(r => r.jamPulang).length;

  // Tren 30 hari terakhir
  const trend = [];
  for (let i = 29; i >= 0; i--) {
    const iso = jakartaParts(new Date(Date.now() - i * 86400000)).isoDate;
    const rows = db.absensi.filter(a => a.tanggal === iso);
    trend.push({
      tanggal: iso,
      label: iso.slice(8, 10) + '/' + iso.slice(5, 7),
      hadir: rows.filter(r => r.statusKehadiran === 'HADIR').length,
      terlambat: rows.filter(r => r.statusKehadiran === 'TERLAMBAT').length,
      izin: rows.filter(r => r.statusKehadiran === 'IZIN').length,
      sakit: rows.filter(r => r.statusKehadiran === 'SAKIT').length,
      alpa: rows.filter(r => r.statusKehadiran === 'ALPA').length,
      dinas: rows.filter(r => r.statusKehadiran === 'DINAS SEKOLAH').length
    });
  }

  // Rekap per kelas hari ini
  const kelasMap = {};
  for (const s of aktif) {
    kelasMap[s.kelas] = kelasMap[s.kelas] || { kelas: s.kelas, total: 0, hadir: 0, terlambat: 0, izin: 0, sakit: 0, alpa: 0 };
    kelasMap[s.kelas].total++;
  }
  for (const r of todayRows) {
    if (!kelasMap[r.kelas]) kelasMap[r.kelas] = { kelas: r.kelas, total: 0, hadir: 0, terlambat: 0, izin: 0, sakit: 0, alpa: 0 };
    const k = kelasMap[r.kelas];
    if (r.statusKehadiran === 'HADIR') k.hadir++;
    else if (r.statusKehadiran === 'TERLAMBAT') k.terlambat++;
    else if (r.statusKehadiran === 'IZIN') k.izin++;
    else if (r.statusKehadiran === 'SAKIT') k.sakit++;
    else if (r.statusKehadiran === 'ALPA') k.alpa++;
  }
  const perKelas = Object.values(kelasMap).sort((a, b) => a.kelas.localeCompare(b.kelas));

  // Persentase kehadiran 30 hari (hadir+terlambat+dinas terhadap seluruh catatan)
  const last30 = new Set(trend.map(t => t.tanggal));
  const rows30 = db.absensi.filter(a => last30.has(a.tanggal));
  const baik = rows30.filter(r => ['HADIR', 'TERLAMBAT', 'DINAS SEKOLAH'].includes(r.statusKehadiran)).length;
  const persenKehadiran = rows30.length ? Math.round((baik / rows30.length) * 100) : 100;

  ok(res, {
    tanggal: p.isoDate, hari: p.hari,
    totalSiswa: aktif.length, hadir, terlambat, izin, sakit, alpa, dinas, belum, sudahPulang,
    persenKehadiran, trend, perKelas,
    sheetsTerhubung: !!(db.settings.sheetsWebappUrl || '').trim()
  });
});

app.get('/api/admin/absensi', auth('admin'), (req, res) => {
  const db = loadDb();
  const { tanggal, kelas, status, q } = req.query;
  const p = jakartaParts();
  let rows = db.absensi.filter(a => a.tanggal === (tanggal || p.isoDate));
  if (kelas) rows = rows.filter(r => r.kelas === kelas);
  if (status) rows = rows.filter(r => r.statusKehadiran === status);
  if (q) {
    const needle = String(q).toLowerCase();
    rows = rows.filter(r => [r.namaSiswa, r.nis, r.kelas].join(' ').toLowerCase().includes(needle));
  }
  rows = rows.sort((a, b) => String(b.jamMasuk || '').localeCompare(String(a.jamMasuk || '')));
  ok(res, {
    tanggal: tanggal || p.isoDate,
    rows: rows.slice(0, 1000).map(r => ({ ...r, fotoMasukTampil: r.fotoMasukUrl || r.fotoMasuk || null, fotoPulangTampil: r.fotoPulangUrl || r.fotoPulang || null }))
  });
});

app.put('/api/admin/absensi/:id', auth('admin'), (req, res) => {
  const db = loadDb();
  const rec = db.absensi.find(a => a.id === req.params.id);
  if (!rec) return fail(res, 404, 'Data absensi tidak ditemukan.');
  const { statusKehadiran, keterangan } = req.body || {};
  if (statusKehadiran !== undefined) {
    if (!STATUS_ENUM.includes(statusKehadiran)) return fail(res, 400, 'Status tidak valid.');
    rec.statusKehadiran = statusKehadiran;
    if (['IZIN', 'SAKIT', 'DINAS SEKOLAH'].includes(statusKehadiran) && rec.jamMasuk) { /* biarkan jam tercatat */ }
  }
  if (keterangan !== undefined) rec.keterangan = String(keterangan).slice(0, 300);
  saveDb();
  logActivity(req.user.username, 'UBAH_STATUS_ABSENSI', `${rec.nis} ${rec.tanggal} → ${rec.statusKehadiran}`, req);
  ok(res, { message: 'Data absensi diperbarui.', row: rec });
});

app.post('/api/admin/absensi/auto-alpa', auth('admin'), (req, res) => {
  const db = loadDb();
  const { tanggal } = req.body || {};
  const iso = tanggal || jakartaParts().isoDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return fail(res, 400, 'Format tanggal harus YYYY-MM-DD.');
  if ((db.settings.holidays || []).some(h => h.tanggal === iso)) return fail(res, 400, 'Tanggal tersebut hari libur.');
  const wd = hariIdDate(iso);
  if (wd === 'Minggu') return fail(res, 400, 'Hari Minggu tidak dibuat ALPA otomatis.');
  let created = 0;
  for (const s of db.siswa.filter(x => x.statusAkun === 'AKTIF')) {
    if (!todayRecord(db, s.nis, iso)) {
      db.absensi.push({ id: randomId('ABS'), tanggal: iso, hari: wd, nis: s.nis, namaSiswa: s.namaLengkap, kelas: s.kelas, jamMasuk: null, jamPulang: null, statusKehadiran: 'ALPA', keterangan: 'ALPA otomatis (tidak ada catatan kehadiran)', latMasuk: null, lngMasuk: null, akurasiMasuk: null, jarakMasuk: null, fotoMasuk: null, latPulang: null, lngPulang: null, akurasiPulang: null, jarakPulang: null, fotoPulang: null, statusVerifikasi: '-' });
      created++;
    }
  }
  saveDb();
  logActivity(req.user.username, 'AUTO_ALPA', `${created} siswa ditandai ALPA untuk ${iso}`, req);
  ok(res, { message: `${created} siswa ditandai ALPA untuk ${iso}.`, created });
});

/* =================================================================
 * ADMIN — MANAJEMEN SISWA
 * =============================================================== */
function publicSiswa(s) {
  const { passwordHash, ...rest } = s;
  return rest;
}

app.get('/api/admin/siswa', auth('admin'), (req, res) => {
  const db = loadDb();
  const { q, kelas } = req.query;
  let rows = [...db.siswa];
  if (kelas) rows = rows.filter(s => s.kelas === kelas);
  if (q) {
    const n = String(q).toLowerCase();
    rows = rows.filter(s => [s.namaLengkap, s.nis, s.nisn, s.kelas, s.username].join(' ').toLowerCase().includes(n));
  }
  rows.sort((a, b) => String(a.kelas).localeCompare(String(b.kelas)) || String(a.namaLengkap).localeCompare(String(b.namaLengkap)));
  const kelasList = [...new Set(db.siswa.map(s => s.kelas))].sort();
  ok(res, { rows: rows.map(publicSiswa), kelasList, total: rows.length });
});

function validateSiswaPayload(body, partial = false) {
  const out = {};
  const reqStr = (k, label, max = 120) => {
    const v = body[k];
    if (v === undefined) return partial ? undefined : null;
    const t = String(v).trim();
    if (!t) return partial ? undefined : `${label} wajib diisi.`;
    if (t.length > max) return `${label} terlalu panjang.`;
    return t;
  };
  const nama = reqStr('namaLengkap', 'Nama lengkap');
  if (typeof nama === 'string' && nama.trim() === '' && !partial) return { error: 'Nama lengkap wajib diisi.' };
  if (typeof nama === 'string') out.namaLengkap = nama; else if (nama === null) return { error: 'Nama lengkap wajib diisi.' };

  const nis = reqStr('nis', 'NIS', 20);
  if (nis === null && !partial) return { error: 'NIS wajib diisi.' };
  if (typeof nis === 'string') { if (!/^[0-9A-Za-z.-]{3,20}$/.test(nis)) return { error: 'NIS tidak valid.' }; out.nis = nis; }

  const nisn = reqStr('nisn', 'NISN', 20);
  if (typeof nisn === 'string') { if (!/^[0-9A-Za-z.-]{3,20}$/.test(nisn)) return { error: 'NISN tidak valid.' }; out.nisn = nisn; }
  else if (nisn === null && !partial) out.nisn = '';

  const kelas = reqStr('kelas', 'Kelas', 40);
  if (kelas === null && !partial) return { error: 'Kelas wajib diisi.' };
  if (typeof kelas === 'string') out.kelas = kelas;

  const jurusan = reqStr('jurusan', 'Jurusan/Kelompok', 60);
  if (typeof jurusan === 'string') out.jurusan = jurusan; else if (jurusan === null) out.jurusan = '';

  const noHp = reqStr('noHp', 'Nomor HP', 20);
  if (typeof noHp === 'string') { if (noHp && !/^[0-9+()\-\s]{6,20}$/.test(noHp)) return { error: 'Nomor HP tidak valid.' }; out.noHp = noHp; } else if (noHp === null) out.noHp = '';

  const username = reqStr('username', 'Username', 40);
  if (typeof username === 'string') { if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) return { error: 'Username hanya huruf/angka/titik/underscore (3-40 karakter).' }; out.username = username; }

  const status = reqStr('statusAkun', 'Status akun', 20);
  if (typeof status === 'string') { if (!['AKTIF', 'NONAKTIF'].includes(status)) return { error: 'Status akun harus AKTIF atau NONAKTIF.' }; out.statusAkun = status; }

  return { value: out };
}

app.post('/api/admin/siswa', auth('admin'), (req, res) => {
  const db = loadDb();
  const v = validateSiswaPayload(req.body || {}, false);
  if (v.error) return fail(res, 400, v.error);
  const data = { ...v.value };
  data.username = data.username || String(data.nis);
  if (db.siswa.some(s => s.username.toLowerCase() === data.username.toLowerCase())) return fail(res, 409, 'Username sudah dipakai.');
  if (db.siswa.some(s => String(s.nis) === String(data.nis))) return fail(res, 409, 'NIS sudah terdaftar.');
  const password = (req.body.password && String(req.body.password).length >= 6) ? String(req.body.password) : 'siswa123';
  const row = { idSiswa: randomId('SIS'), ...data, nisn: data.nisn || '', jurusan: data.jurusan || '', noHp: data.noHp || '', passwordHash: hashPassword(password), fotoReferensi: null, statusAkun: data.statusAkun || 'AKTIF', dibuatPada: new Date().toISOString() };
  db.siswa.push(row);
  saveDb();
  logActivity(req.user.username, 'TAMBAH_SISWA', `${row.namaLengkap} (${row.nis})`, req);
  ok(res, { message: 'Siswa ditambahkan.', row: publicSiswa(row), passwordAwal: req.body.password ? undefined : password });
});

app.put('/api/admin/siswa/:id', auth('admin'), (req, res) => {
  const db = loadDb();
  const row = db.siswa.find(s => s.idSiswa === req.params.id);
  if (!row) return fail(res, 404, 'Siswa tidak ditemukan.');
  const v = validateSiswaPayload(req.body || {}, true);
  if (v.error) return fail(res, 400, v.error);
  const data = v.value;
  if (data.username && db.siswa.some(s => s.idSiswa !== row.idSiswa && s.username.toLowerCase() === data.username.toLowerCase())) return fail(res, 409, 'Username sudah dipakai.');
  if (data.nis && db.siswa.some(s => s.idSiswa !== row.idSiswa && String(s.nis) === String(data.nis))) return fail(res, 409, 'NIS sudah dipakai.');
  Object.assign(row, data);
  saveDb();
  logActivity(req.user.username, 'UBAH_SISWA', `${row.namaLengkap} (${row.nis})`, req);
  ok(res, { message: 'Data siswa diperbarui.', row: publicSiswa(row) });
});

app.delete('/api/admin/siswa/:id', auth('admin'), (req, res) => {
  const db = loadDb();
  const row = db.siswa.find(s => s.idSiswa === req.params.id);
  if (!row) return fail(res, 404, 'Siswa tidak ditemukan.');
  row.statusAkun = 'NONAKTIF'; // soft delete (data absensi tetap tersimpan)
  saveDb();
  logActivity(req.user.username, 'NONAKTIFKAN_SISWA', `${row.namaLengkap} (${row.nis})`, req);
  ok(res, { message: 'Akun siswa dinonaktifkan. Riwayat absensi tetap tersimpan.' });
});

app.post('/api/admin/siswa/:id/reset-password', auth('admin'), (req, res) => {
  const db = loadDb();
  const row = db.siswa.find(s => s.idSiswa === req.params.id);
  if (!row) return fail(res, 404, 'Siswa tidak ditemukan.');
  const baru = 'siswa' + crypto.randomBytes(4).toString('hex'); // 13 karakter, mudah dibacakan
  row.passwordHash = hashPassword(baru);
  saveDb();
  logActivity(req.user.username, 'RESET_PASSWORD', `${row.namaLengkap} (${row.nis})`, req);
  ok(res, { message: 'Password direset.', passwordBaru: baru });
});

app.post('/api/admin/siswa/import', auth('admin'), (req, res) => {
  const db = loadDb();
  const { rows } = req.body || {};
  if (!Array.isArray(rows) || rows.length === 0) return fail(res, 400, 'Tidak ada data untuk diimpor.');
  if (rows.length > 2000) return fail(res, 400, 'Maksimal 2000 baris per impor.');
  let created = 0, updated = 0; const errors = [];
  rows.forEach((r, i) => {
    const line = i + 2;
    const nama = String(r.nama_lengkap || r.namaLengkap || r.nama || '').trim();
    const nis = String(r.nis || '').trim();
    const kelas = String(r.kelas || '').trim();
    if (!nama || !nis || !kelas) { errors.push(`Baris ${line}: nama/NIS/kelas kosong`); return; }
    const payload = { namaLengkap: nama, nis, nisn: String(r.nisn || '').trim(), kelas, jurusan: String(r.jurusan || '').trim(), noHp: String(r.no_hp || r.noHp || '').trim(), username: String(r.username || nis).trim() };
    const existing = db.siswa.find(s => String(s.nis) === nis);
    if (existing) {
      // Hanya perbarui field yang terisi di CSV — jangan timpa dengan kosong
      for (const [k, v] of Object.entries(payload)) { if (String(v).trim() !== '') existing[k] = v; }
      updated++;
    }
    else {
      db.siswa.push({ idSiswa: randomId('SIS'), ...payload, passwordHash: hashPassword('siswa123'), fotoReferensi: null, statusAkun: 'AKTIF', dibuatPada: new Date().toISOString() });
      created++;
    }
  });
  saveDb();
  logActivity(req.user.username, 'IMPORT_SISWA', `+${created} baru, ${updated} diperbarui, ${errors.length} gagal`, req);
  ok(res, { message: `Impor selesai: ${created} siswa baru, ${updated} diperbarui, ${errors.length} baris dilewati.`, created, updated, errors: errors.slice(0, 50) });
});

app.get('/api/admin/siswa/export.csv', auth('admin'), (req, res) => {
  const db = loadDb();
  const headers = ['NIS', 'NISN', 'Nama Lengkap', 'Username', 'Kelas', 'Jurusan', 'No HP', 'Status Akun'];
  const rows = db.siswa.map(s => [s.nis, s.nisn, s.namaLengkap, s.username, s.kelas, s.jurusan, s.noHp, s.statusAkun]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="data-siswa-sma1muntilan.csv"');
  res.send('﻿' + toCSV(headers, rows));
});

/* =================================================================
 * ADMIN — LAPORAN / REKAP
 * =============================================================== */
function filterReport(db, query) {
  const { from, to, kelas, status, q } = query;
  let rows = [...db.absensi];
  if (from) rows = rows.filter(r => r.tanggal >= from);
  if (to) rows = rows.filter(r => r.tanggal <= to);
  if (kelas) rows = rows.filter(r => r.kelas === kelas);
  if (status) rows = rows.filter(r => r.statusKehadiran === status);
  if (q) {
    const n = String(q).toLowerCase();
    rows = rows.filter(r => [r.namaSiswa, r.nis, r.kelas].join(' ').toLowerCase().includes(n));
  }
  rows.sort((a, b) => a.tanggal.localeCompare(b.tanggal) || String(a.kelas).localeCompare(String(b.kelas)) || String(a.namaSiswa).localeCompare(String(b.namaSiswa)));
  return rows;
}
function summarize(rows) {
  const sum = { HADIR: 0, TERLAMBAT: 0, IZIN: 0, SAKIT: 0, ALPA: 0, 'DINAS SEKOLAH': 0 };
  for (const r of rows) if (sum[r.statusKehadiran] !== undefined) sum[r.statusKehadiran]++;
  return { ...sum, TOTAL: rows.length };
}

app.get('/api/admin/report', auth('admin'), (req, res) => {
  const db = loadDb();
  const rows = filterReport(db, req.query);
  ok(res, { summary: summarize(rows), rows: rows.slice(0, 5000), total: rows.length });
});

app.get('/api/admin/report.csv', auth('admin'), (req, res) => {
  const db = loadDb();
  const rows = filterReport(db, req.query);
  const headers = ['Tanggal', 'Hari', 'NIS', 'Nama Siswa', 'Kelas', 'Jam Masuk', 'Jam Pulang', 'Status Kehadiran', 'Keterangan', 'Latitude Masuk', 'Longitude Masuk', 'Akurasi GPS Masuk (m)', 'Jarak dari Sekolah Masuk (m)', 'Latitude Pulang', 'Longitude Pulang', 'Akurasi GPS Pulang (m)', 'Jarak dari Sekolah Pulang (m)', 'Status Verifikasi'];
  const body = rows.map(r => [r.tanggal, r.hari, r.nis, r.namaSiswa, r.kelas, r.jamMasuk || '-', r.jamPulang || '-', r.statusKehadiran, r.keterangan || '', r.latMasuk ?? '', r.lngMasuk ?? '', r.akurasiMasuk ?? '', r.jarakMasuk ?? '', r.latPulang ?? '', r.lngPulang ?? '', r.akurasiPulang ?? '', r.jarakPulang ?? '', r.statusVerifikasi || '']);
  const s = summarize(rows);
  body.push([]);
  body.push(['RINGKASAN', '', '', '', '', '', '', `HADIR:${s.HADIR} TERLAMBAT:${s.TERLAMBAT} IZIN:${s.IZIN} SAKIT:${s.SAKIT} ALPA:${s.ALPA} DINAS:${s['DINAS SEKOLAH']}`, `TOTAL:${s.TOTAL}`]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="rekap-absensi_${req.query.from || 'awal'}_sd_${req.query.to || 'akhir'}.csv"`);
  res.send('﻿' + toCSV(headers, body));
});

/* =================================================================
 * ADMIN — PENGATURAN
 * =============================================================== */
function validateSettings(body) {
  const s = {};
  const str = (k, max = 200) => { if (body[k] !== undefined) { const v = String(body[k]).trim(); if (v.length > max) throw new Error(`${k} terlalu panjang`); s[k] = v; } };
  str('namaSekolah', 120); str('alamatSekolah', 200); str('tahunPelajaran', 20); str('semester', 20);
  str('jamMulaiAbsen', 5); str('batasTerlambat', 5); str('akhirAbsenMasuk', 5); str('jamMulaiPulang', 5); str('akhirAbsenPulang', 5);
  for (const k of ['jamMulaiAbsen', 'batasTerlambat', 'akhirAbsenMasuk', 'jamMulaiPulang', 'akhirAbsenPulang']) {
    if (s[k] !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s[k])) throw new Error(`Format jam ${k} harus HH:MM (24 jam).`);
  }
  if (body.latitudeSekolah !== undefined) { const v = Number(body.latitudeSekolah); if (!Number.isFinite(v) || v < -90 || v > 90) throw new Error('Latitude sekolah tidak valid.'); s.latitudeSekolah = v; }
  if (body.longitudeSekolah !== undefined) { const v = Number(body.longitudeSekolah); if (!Number.isFinite(v) || v < -180 || v > 180) throw new Error('Longitude sekolah tidak valid.'); s.longitudeSekolah = v; }
  if (body.radiusAbsensi !== undefined) { const v = Number(body.radiusAbsensi); if (!Number.isFinite(v) || v < 10 || v > 5000) throw new Error('Radius absensi harus 10–5000 meter.'); s.radiusAbsensi = Math.round(v); }
  if (body.akurasiGpsMax !== undefined) { const v = Number(body.akurasiGpsMax); if (!Number.isFinite(v) || v < 10 || v > 1000) throw new Error('Batas akurasi GPS harus 10–1000 meter.'); s.akurasiGpsMax = Math.round(v); }
  str('sheetsWebappUrl', 500); str('driveFolderId', 120); str('spreadsheetId', 120); str('sheetsSecret', 120);
  if (s.sheetsWebappUrl && !/^https:\/\/script\.google\.com\//.test(s.sheetsWebappUrl) && !/^https:\/\//.test(s.sheetsWebappUrl)) throw new Error('URL Apps Script harus diawali https://');
  if (body.holidays !== undefined) {
    if (!Array.isArray(body.holidays)) throw new Error('Format hari libur tidak valid.');
    s.holidays = body.holidays.slice(0, 60).map(h => ({ tanggal: String(h.tanggal || '').slice(0, 10), keterangan: String(h.keterangan || '').slice(0, 120) })).filter(h => /^\d{4}-\d{2}-\d{2}$/.test(h.tanggal));
  }
  return s;
}

app.get('/api/admin/pengaturan', auth('admin'), (req, res) => {
  ok(res, { settings: loadDb().settings });
});

app.put('/api/admin/pengaturan', auth('admin'), (req, res) => {
  try {
    const db = loadDb();
    const update = validateSettings(req.body || {});
    Object.assign(db.settings, update);
    saveDb();
    logActivity(req.user.username, 'UBAH_PENGATURAN', Object.keys(update).join(', '), req);
    ok(res, { message: 'Pengaturan tersimpan.', settings: db.settings });
  } catch (e) {
    fail(res, 400, e.message);
  }
});

app.post('/api/admin/pengaturan/logo', auth('admin'), (req, res) => {
  const { dataUrl } = req.body || {};
  const m = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) return fail(res, 400, 'Format logo harus PNG/JPG/WEBP/SVG.');
  const ext = m[1] === 'svg+xml' ? 'svg' : (m[1] === 'jpeg' ? 'jpg' : m[1]);
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2 * 1024 * 1024) return fail(res, 400, 'Logo maksimal 2 MB.');
  if (!fs.existsSync(LOGO_DIR)) fs.mkdirSync(LOGO_DIR, { recursive: true });
  const filename = `logo-sekolah-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(LOGO_DIR, filename), buf);
  const db = loadDb();
  db.settings.logoUrl = `/media/logo/${filename}`;
  saveDb();
  logActivity(req.user.username, 'UBAH_LOGO', filename, req);
  ok(res, { message: 'Logo sekolah diperbarui.', logoUrl: db.settings.logoUrl });
});

/* ---------- Integrasi Google Sheets ---------- */
app.post('/api/admin/sheets/test', auth('admin'), async (req, res) => {
  const r = await testConnection();
  ok(res, { result: r });
});
app.post('/api/admin/sheets/setup', auth('admin'), async (req, res) => {
  const r = await initSheets();
  logActivity(req.user.username, 'SETUP_SHEETS', r.ok ? 'Struktur sheet dibuat/diverifikasi' : ('Gagal: ' + (r.message || '')), req);
  ok(res, { result: r });
});
app.post('/api/admin/sheets/sync-siswa', auth('admin'), async (req, res) => {
  const r = await syncStudentsFromSheet();
  if (!r.ok) return fail(res, 502, r.message || 'Gagal mengambil data dari Google Sheets.');
  const db = loadDb();
  const rows = Array.isArray(r.rows) ? r.rows : [];
  let created = 0, updated = 0; const errors = [];
  rows.forEach((row, i) => {
    const nis = String(row.nis || '').trim();
    const nama = String(row.namaLengkap || row.nama_lengkap || '').trim();
    if (!nis || !nama) { errors.push(`Baris ${i + 1}: NIS/nama kosong`); return; }
    const payload = { nis, nisn: String(row.nisn || '').trim(), namaLengkap: nama, username: String(row.username || nis).trim(), kelas: String(row.kelas || '').trim(), jurusan: String(row.jurusan || '').trim(), noHp: String(row.noHp || row.nomor_hp || '').trim() };
    const pass = String(row.passwordHash || row.password_hash || '').trim();
    const existing = db.siswa.find(s => String(s.nis) === nis);
    if (existing) {
      Object.assign(existing, payload);
      if (pass) existing.passwordHash = pass.startsWith('scrypt$') ? pass : hashPassword(pass);
      if (row.statusAkun || row.status_akun) existing.statusAkun = String(row.statusAkun || row.status_akun).toUpperCase().includes('NON') ? 'NONAKTIF' : 'AKTIF';
      updated++;
    } else {
      db.siswa.push({ idSiswa: randomId('SIS'), ...payload, passwordHash: pass ? (pass.startsWith('scrypt$') ? pass : hashPassword(pass)) : hashPassword('siswa123'), fotoReferensi: String(row.fotoReferensi || '') || null, statusAkun: 'AKTIF', dibuatPada: new Date().toISOString() });
      created++;
    }
  });
  saveDb();
  logActivity(req.user.username, 'SYNC_SISWA_SHEETS', `+${created} baru, ${updated} diperbarui`, req);
  ok(res, { message: `Sinkronisasi selesai: ${created} siswa baru, ${updated} diperbarui, ${errors.length} dilewati.`, created, updated, errors: errors.slice(0, 50) });
});

/* =================================================================
 * ADMIN — MANAJEMEN AKUN ADMIN & LOG
 * =============================================================== */
app.get('/api/admin/admins', auth('admin'), (req, res) => {
  const db = loadDb();
  ok(res, { rows: db.admin.map(a => ({ idAdmin: a.idAdmin, username: a.username, namaAdmin: a.namaAdmin, levelAkses: a.levelAkses, statusAkun: a.statusAkun })) });
});
app.post('/api/admin/admins', auth('admin'), (req, res) => {
  const { username, namaAdmin, levelAkses, password } = req.body || {};
  if (!username || !namaAdmin || !password) return fail(res, 400, 'Username, nama, dan password wajib diisi.');
  if (String(password).length < 6) return fail(res, 400, 'Password minimal 6 karakter.');
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(String(username))) return fail(res, 400, 'Username tidak valid.');
  const db = loadDb();
  if (db.admin.some(a => a.username.toLowerCase() === String(username).toLowerCase())) return fail(res, 409, 'Username admin sudah dipakai.');
  const row = { idAdmin: randomId('ADM'), username: String(username), passwordHash: hashPassword(String(password)), namaAdmin: String(namaAdmin).slice(0, 120), levelAkses: ['SUPERADMIN', 'ADMIN', 'OPERATOR'].includes(levelAkses) ? levelAkses : 'ADMIN', statusAkun: 'AKTIF' };
  db.admin.push(row);
  saveDb();
  logActivity(req.user.username, 'TAMBAH_ADMIN', row.username, req);
  ok(res, { message: 'Akun admin dibuat.', row: { idAdmin: row.idAdmin, username: row.username, namaAdmin: row.namaAdmin, levelAkses: row.levelAkses, statusAkun: row.statusAkun } });
});
app.post('/api/admin/admins/:id/toggle-status', auth('admin'), (req, res) => {
  const db = loadDb();
  const row = db.admin.find(a => a.idAdmin === req.params.id);
  if (!row) return fail(res, 404, 'Admin tidak ditemukan.');
  if (row.idAdmin === req.user.sub) return fail(res, 400, 'Tidak bisa menonaktifkan akun sendiri.');
  row.statusAkun = row.statusAkun === 'AKTIF' ? 'NONAKTIF' : 'AKTIF';
  saveDb();
  logActivity(req.user.username, 'TOGGLE_ADMIN', `${row.username} → ${row.statusAkun}`, req);
  ok(res, { message: `Akun ${row.username} sekarang ${row.statusAkun}.` });
});

app.get('/api/admin/logs', auth('admin'), (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 300, 1000);
  ok(res, { rows: loadDb().logs.slice(0, limit) });
});

/* =================================================================
 * STATIC & SPA ROUTES
 * =============================================================== */
/* Logo yang diunggah admin — publik (bukan data pribadi) */
app.get('/media/logo/:file', (req, res) => {
  const file = path.basename(req.params.file);
  const full = path.join(LOGO_DIR, file);
  if (!full.startsWith(LOGO_DIR) || !fs.existsSync(full)) return fail(res, 404, 'Logo tidak ditemukan.');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(full);
});

/* Sajikan frontend bila foldernya ada (monorepo / dev lokal).
   Pada deploy split (frontend di Vercel), backend murni API — frontend dilayani Vercel. */
if (fs.existsSync(FRONTEND_DIR)) {
  app.use(express.static(FRONTEND_DIR, { index: false, maxAge: '5m' }));
  app.get('/', (req, res) => res.sendFile(path.join(FRONTEND_DIR, 'index.html')));
  app.get('/siswa', (req, res) => res.sendFile(path.join(FRONTEND_DIR, 'siswa.html')));
  app.get('/admin', (req, res) => res.sendFile(path.join(FRONTEND_DIR, 'admin.html')));
} else {
  app.get('/', (req, res) => ok(res, { service: 'SIABSENSI API', message: 'Backend aktif. Frontend disajikan terpisah (mis. Vercel).', health: '/api/public/sekolah' }));
}

app.use('/api', (req, res) => fail(res, 404, 'Endpoint tidak ditemukan.'));
app.use((err, req, res, next) => { console.error(err); if (res.headersSent) return; fail(res, 500, 'Kesalahan server.'); });

app.listen(PORT, '0.0.0.0', () => {
  loadDb();
  console.log(`\n  SIA SMA Negeri 1 Muntilan — backend di http://0.0.0.0:${PORT}`);
  console.log(`  Frontend: ${fs.existsSync(FRONTEND_DIR) ? 'dilayani dari ../frontend (mode monorepo)' : 'terpisah (API-only; set rewrites di Vercel)'}`);
  console.log(`  Mode Sheets: ${loadDb().settings.sheetsWebappUrl ? 'TERHUBUNG (mirror aktif)' : 'LOKAL (isi URL Apps Script di menu Pengaturan)'}\n`);
});
