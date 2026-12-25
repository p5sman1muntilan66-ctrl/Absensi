/**
 * ============================================================
 *  SIABSENSI SMA NEGERI 1 MUNTILAN — Backend 100% Google
 *  Google Apps Script Web App: API + Google Sheets (DB) + Drive (foto)
 * ============================================================
 *  DEPLOY:
 *   1. Spreadsheet "Master Absensi" -> Extensions/Ekstensi -> Apps Script
 *   2. Hapus isi kode lama, tempel SELURUH kode ini, Save (ikon disket)
 *   3. Deploy -> Manage deployments -> ikon pensil -> Version: New version -> Deploy
 *      (URL /exec TETAP SAMA — tidak perlu ubah config.js lagi setelah ini)
 *   4. Frontend (menu Pengaturan) langsung jalan. Tidak perlu server lain.
 *
 *  KEAMANAN: tidak ada secret di kode ini. Semua endpoint selain publik
 *  wajib sesi login (Bearer/hash diverifikasi server-side). Password disimpan
 *  sha256+salt ("sha256$salt$hash"); password polos lama di sheet tetap bisa
 *  login (kompatibilitas) dan otomatis diganti saat reset/ganti password.
 *  Ganti password bawaan admin SEGERA setelah live.
 * ============================================================
 */

const SHEET_ID  = '1cFC-vgywiOYqXIrI9nKKq476c896ZvMZqtuaHn90OEo';
const FOLDER_ID = '1l7_wqttYz2RuVWsPZyl76qXSCP5K2OYm';
const SESSION_TTL = 21600; // CacheService maks 6 jam
const DEFAULT_SISWA_PW = 'siswa123';
const DEFAULT_ADMIN_PW = 'admin123';

const HDR = {
  DATA_SISWA: ['ID_SISWA','NIS','NISN','NAMA_LENGKAP','USERNAME','PASSWORD_HASH','KELAS','JURUSAN_KELAS','NOMOR_HP','FOTO_REFERENSI','STATUS_AKUN'],
  ABSENSI: ['ID_ABSENSI','TANGGAL','HARI','NIS','NAMA_SISWA','KELAS','JAM_MASUK','JAM_PULANG','STATUS_KEHADIRAN','KETERANGAN','LATITUDE_MASUK','LONGITUDE_MASUK','AKURASI_GPS_MASUK','JARAK_DARI_SEKOLAH_MASUK','FOTO_SELFIE_MASUK','LATITUDE_PULANG','LONGITUDE_PULANG','AKURASI_GPS_PULANG','JARAK_DARI_SEKOLAH_PULANG','FOTO_SELFIE_PULANG','STATUS_VERIFIKASI'],
  ADMIN: ['ID_ADMIN','USERNAME','PASSWORD_HASH','NAMA_ADMIN','LEVEL_AKSES','STATUS_AKUN'],
  LOG_AKTIVITAS: ['ID_LOG','WAKTU','USERNAME','AKTIVITAS','KETERANGAN','IP_ADDRESS','PERANGKAT']
};

/* ---------- util dasar ---------- */
function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function ss() { return SpreadsheetApp.openById(SHEET_ID); }
function ensureSheet(name, headers, seedRow) {
  let sh = ss().getSheetByName(name);
  if (!sh) sh = ss().insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#10254a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    if (seedRow) sh.getRange(2, 1, 1, seedRow.length).setValues([seedRow]);
  }
  return sh;
}
function sheetSetup() {
  ensureSheet('DATA_SISWA', HDR.DATA_SISWA);
  ensureSheet('ABSENSI', HDR.ABSENSI);
  ensureSheet('PENGATURAN', ['NAMA_SEKOLAH','LATITUDE_SEKOLAH','LONGITUDE_SEKOLAH','RADIUS_ABSENSI','JAM_MASUK','BATAS_TERLAMBAT','JAM_PULANG','TAHUN_PELAJARAN','SEMESTER'],
    ['SMA NEGERI 1 MUNTILAN', -7.5707, 110.2904, 100, '06:00', '07:15', '15:00', '2026/2027', 'Ganjil']);
  ensureSheet('ADMIN', HDR.ADMIN);
  ensureSheet('LOG_AKTIVITAS', HDR.LOG_AKTIVITAS);
  const def = ss().getSheetByName('Sheet1') || ss().getSheetByName('Sheet');
  if (def && def.getLastRow() === 0 && ss().getSheets().length > 5) ss().deleteSheet(def);
  // Seed admin default HANYA bila sheet ADMIN kosong
  const adm = ss().getSheetByName('ADMIN');
  if (adm.getLastRow() <= 1) {
    adm.appendRow(['ADM-DEFAULT-01', 'admin', hashPassword(DEFAULT_ADMIN_PW), 'Administrator Absensi', 'SUPERADMIN', 'AKTIF']);
  }
}
function rowsAsObjects(sh) {
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(h => String(h).trim().toLowerCase().replace(/\s+/g, '_'));
  return values.slice(1).filter(r => r.some(c => String(c) !== '')).map(r => {
    const o = {}; headers.forEach((h, i) => { o[h] = r[i]; }); return o;
  });
}
function strOrDate(v) { return (v instanceof Date) ? Utilities.formatDate(v, 'Asia/Jakarta', 'yyyy-MM-dd') : String(v); }
function timeStr(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Jakarta', 'HH:mm:ss');
  const s = String(v); return s.length === 5 ? s + ':00' : s;
}
function appendLog(username, aktivitas, keterangan, ua) {
  try {
    const sh = ensureSheet('LOG_AKTIVITAS', HDR.LOG_AKTIVITAS);
    sh.appendRow(['LOG-' + new Date().getTime(), Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss'), username, aktivitas, keterangan || '', '-', String(ua || 'AppsScript').slice(0, 180)]);
  } catch (e) { /* jangan gagalkan request karena log */ }
}

/* ---------- SHA-256 + salt (kompatibel dengan isi sheet lama) ---------- */
function hexDigest(algo, input) {
  const raw = Utilities.computeDigest(algo, Utilities.newBlob(input).getBytes());
  return raw.map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}
function hashPassword(password) {
  const salt = Utilities.getUuid().replace(/-/g, '').slice(0, 32);
  return 'sha256$' + salt + '$' + hexDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + String(password));
}
function verifyPassword(password, stored) {
  stored = String(stored || '');
  if (stored.indexOf('sha256$') === 0) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const calc = hexDigest(Utilities.DigestAlgorithm.SHA_256, parts[1] + ':' + String(password));
    return timingSafeEqual(calc, parts[2]);
  }
  // Kompatibilitas: password polos lama di sheet -> cocokkan langsung
  return timingSafeEqual(String(password), stored);
}
function timingSafeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function randomId(prefix) { return prefix + '-' + Date.now().toString(36).toUpperCase() + '-' + Utilities.getUuid().slice(0, 8).toUpperCase(); }

/* ---------- waktu Asia/Jakarta ---------- */
const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
function jakartaParts(date) {
  date = date || new Date();
  const p = {};
  const fmt = Utilities.formatDate(date, 'Asia/Jakarta', "yyyy-MM-dd|HH:mm:ss|HH");
  const parts = fmt.split('|');
  p.isoDate = parts[0]; p.jam = parts[1];
  const wd = new Date(Date.UTC(+p.isoDate.slice(0, 4), +p.isoDate.slice(5, 7) - 1, +p.isoDate.slice(8, 10))).getUTCDay();
  p.hari = HARI_ID[wd]; p.weekdayIdx = wd;
  return p;
}
function hariIdDate(isoDate) {
  const s = String(isoDate).slice(0, 10).split('-');
  return HARI_ID[new Date(Date.UTC(+s[0], +s[1] - 1, +s[2])).getUTCDay()];
}
function jamInt(hhmm) { const p = String(hhmm).split(':'); return (+p[0] || 0) * 60 + (+p[1] || 0); }
function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

/* ---------- settings (Script Properties) ---------- */
const SETTINGS_KEY = 'SIABSENSI_SETTINGS_v1';
function defaultSettings() {
  return {
    namaSekolah: 'SMA NEGERI 1 MUNTILAN',
    alamatSekolah: 'Muntilan, Kabupaten Magelang, Jawa Tengah',
    logoUrl: '/assets/logo-smanda.png',
    latitudeSekolah: -7.5707, longitudeSekolah: 110.2904,
    radiusAbsensi: 100, akurasiGpsMax: 150,
    jamMulaiAbsen: '06:00', batasTerlambat: '07:15', akhirAbsenMasuk: '23:59',
    jamMulaiPulang: '13:00', akhirAbsenPulang: '17:00',
    tahunPelajaran: '2026/2027', semester: 'Ganjil',
    holidays: [{ tanggal: '2027-01-01', keterangan: 'Tahun Baru 2027' }]
  };
}
function getSettings() {
  const raw = PropertiesService.getScriptProperties().getProperty(SETTINGS_KEY);
  if (!raw) return defaultSettings();
  try { const s = JSON.parse(raw); const d = defaultSettings(); for (const k in d) if (s[k] === undefined) s[k] = d[k]; return s; }
  catch (e) { return defaultSettings(); }
}
function saveSettings(s) { PropertiesService.getScriptProperties().setProperty(SETTINGS_KEY, JSON.stringify(s)); }

/* ---------- sesi (CacheService) ---------- */
function sessKey(token) { return 'sess_' + token; }
function createSession(payload) {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const cache = CacheService.getScriptCache();
  cache.put(sessKey(token), JSON.stringify(payload), SESSION_TTL);
  return token;
}
function getSession(token) {
  if (!token) return null;
  const raw = CacheService.getScriptCache().get(sessKey(token));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}
function destroySession(token) { if (token) CacheService.getScriptCache().remove(sessKey(token)); }
function requireRole(token, role) {
  const s = getSession(token);
  if (!s) return { error: { status: 401, message: 'Sesi berakhir. Silakan login kembali.' } };
  if (role && s.role !== role) return { error: { status: 403, message: 'Akses ditolak: khusus ' + role } };
  return { session: s };
}

/* ---------- rate limit sederhana (best-effort) ---------- */
function rateLimit(key, limit, windowSec) {
  const cache = CacheService.getScriptCache();
  const full = 'rl_' + key;
  let rec = null;
  try { rec = JSON.parse(cache.get(full) || 'null'); } catch (e) { rec = null; }
  const now = Date.now();
  if (!rec || now - rec.start > windowSec * 1000) rec = { start: now, count: 0 };
  rec.count++;
  cache.put(full, JSON.stringify(rec), windowSec);
  return rec.count <= limit;
}

/* ---------- objek pengguna aman ---------- */
function safeSiswa(s) {
  return { id: s.idSiswa, nis: s.nis, nisn: s.nisn, nama: s.namaLengkap, username: s.username, kelas: s.kelas, jurusan: s.jurusan, noHp: s.noHp, fotoReferensi: s.fotoReferensi || null, role: 'siswa', levelAkses: null };
}
function safeAdmin(a) {
  return { id: a.idAdmin, nis: null, nisn: null, nama: a.namaAdmin, username: a.username, kelas: null, jurusan: null, noHp: null, fotoReferensi: null, role: 'admin', levelAkses: a.levelAkses };
}
function readSiswa() {
  return rowsAsObjects(ensureSheet('DATA_SISWA', HDR.DATA_SISWA)).map((r, i) => ({
    rowIndex: i + 2,
    idSiswa: String(r.id_siswa || ''), nis: String(r.nis || ''), nisn: String(r.nisn || ''),
    namaLengkap: String(r.nama_lengkap || ''), username: String(r.username || ''), passwordHash: String(r.password_hash || ''),
    kelas: String(r.kelas || ''), jurusan: String(r.jurusan_kelas || r.jurusan || ''), noHp: String(r.nomor_hp || r.no_hp || ''),
    fotoReferensi: String(r.foto_referensi || '') || null, statusAkun: String(r.status_akun || 'AKTIF').toUpperCase()
  }));
}
function readAdmins() {
  return rowsAsObjects(ensureSheet('ADMIN', HDR.ADMIN)).map((r, i) => ({
    rowIndex: i + 2,
    idAdmin: String(r.id_admin || ''), username: String(r.username || ''), passwordHash: String(r.password_hash || ''),
    namaAdmin: String(r.nama_admin || ''), levelAkses: String(r.level_akses || 'ADMIN'), statusAkun: String(r.status_akun || 'AKTIF').toUpperCase()
  }));
}
function writeSiswaRow(rowIndex, s) {
  const sh = ensureSheet('DATA_SISWA', HDR.DATA_SISWA);
  sh.getRange(rowIndex, 1, 1, HDR.DATA_SISWA.length).setValues([[
    s.idSiswa, s.nis, s.nisn, s.namaLengkap, s.username, s.passwordHash, s.kelas, s.jurusan, s.noHp, s.fotoReferensi || '', s.statusAkun
  ]]);
}
function findSiswaRowIndexByNis(nis) {
  const list = readSiswa();
  for (const s of list) if (String(s.nis) === String(nis)) return s.rowIndex;
  return -1;
}
function readAbsensi() {
  return rowsAsObjects(ensureSheet('ABSENSI', HDR.ABSENSI)).map(r => ({
    id: String(r.id_absensi || ''), tanggal: strOrDate(r.tanggal).slice(0, 10), hari: String(r.hari || ''),
    nis: String(r.nis || ''), namaSiswa: String(r.nama_siswa || ''), kelas: String(r.kelas || ''),
    jamMasuk: r.jam_masuk ? timeStr(r.jam_masuk).slice(0, 8) : null,
    jamPulang: r.jam_pulang ? timeStr(r.jam_pulang).slice(0, 8) : null,
    statusKehadiran: String(r.status_kehadiran || ''), keterangan: String(r.keterangan || ''),
    latMasuk: numOrNull(r.latitude_masuk), lngMasuk: numOrNull(r.longitude_masuk),
    akurasiMasuk: numOrNull(r.akurasi_gps_masuk), jarakMasuk: numOrNull(r.jarak_dari_sekolah_masuk),
    fotoMasuk: String(r.foto_selfie_masuk || '') || null,
    latPulang: numOrNull(r.latitude_pulang), lngPulang: numOrNull(r.longitude_pulang),
    akurasiPulang: numOrNull(r.akurasi_gps_pulang), jarakPulang: numOrNull(r.jarak_dari_sekolah_pulang),
    fotoPulang: String(r.foto_selfie_pulang || '') || null,
    statusVerifikasi: String(r.status_verifikasi || '')
  }));
}
function numOrNull(v) { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function writeAbsensiRow(rowIndex, a) {
  const sh = ensureSheet('ABSENSI', HDR.ABSENSI);
  sh.getRange(rowIndex, 1, 1, HDR.ABSENSI.length).setValues([[
    a.id, a.tanggal, a.hari, a.nis, a.namaSiswa, a.kelas, a.jamMasuk || '', a.jamPulang || '',
    a.statusKehadiran, a.keterangan || '',
    a.latMasuk === null ? '' : a.latMasuk, a.lngMasuk === null ? '' : a.lngMasuk, a.akurasiMasuk === null ? '' : a.akurasiMasuk, a.jarakMasuk === null ? '' : a.jarakMasuk, a.fotoMasuk || '',
    a.latPulang === null ? '' : a.latPulang, a.lngPulang === null ? '' : a.lngPulang, a.akurasiPulang === null ? '' : a.akurasiPulang, a.jarakPulang === null ? '' : a.jarakPulang, a.fotoPulang || '',
    a.statusVerifikasi || ''
  ]]);
}
function findAbsensiRowIndex(nis, isoDate) {
  const sh = ensureSheet('ABSENSI', HDR.ABSENSI);
  const last = sh.getLastRow();
  if (last <= 1) return -1;
  const vals = sh.getRange(2, 2, last - 1, 3).getValues(); // TANGGAL, HARI, NIS
  for (let i = 0; i < vals.length; i++) {
    if (strOrDate(vals[i][0]).slice(0, 10) === isoDate && String(vals[i][2]) === String(nis)) return i + 2;
  }
  return -1;
}

/* ---------- CSV ---------- */
function csvEscape(v) {
  const s = String(v === null || v === undefined ? '' : v);
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCSV(headers, rows) {
  return [headers.join(',')].concat(rows.map(r => r.map(csvEscape).join(','))).join('\r\n');
}

/* ---------- HTTP layer ---------- */
function doGet(e) {
  const path = String((e && e.parameter && e.parameter.path) || '/');
  const token = (e && e.parameter && e.parameter.token) || null;
  const query = extractQuery(path);
  try { return jsonOut(route('GET', pathOnly(path), query, null, token, 'AppsScript GET')); }
  catch (err) { return jsonOut({ ok: false, status: 500, message: 'Error Apps Script: ' + (err && err.message ? err.message : err) }); }
}
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return jsonOut({ ok: false, status: 400, message: 'Body bukan JSON valid.' }); }
  const method = String(body.method || 'POST').toUpperCase();
  const path = String(body.path || '/');
  const routeBody = body.body || {};
  const token = body.token || null;
  const ua = body.ua || 'AppsScript';
  const query = extractQuery(path);
  try { return jsonOut(route(method, pathOnly(path), query, routeBody, token, ua)); }
  catch (err) { return jsonOut({ ok: false, status: 500, message: 'Error Apps Script: ' + (err && err.message ? err.message : err) }); }
}
function pathOnly(p) { return String(p).split('?')[0]; }
function extractQuery(p) {
  const s = String(p); const i = s.indexOf('?');
  const out = {};
  if (i < 0) return out;
  s.slice(i + 1).split('&').forEach(pair => {
    if (!pair) return;
    const idx = pair.indexOf('=');
    const k = idx < 0 ? pair : pair.slice(0, idx);
    const v = idx < 0 ? '' : pair.slice(idx + 1);
    try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { out[k] = v; }
  });
  return out;
}
function ok(data) { return Object.assign({ ok: true }, data || {}); }
function fail(status, message, extra) { return Object.assign({ ok: false, status: status, message: message }, extra || {}); }

/* =================================================================
 * ROUTER
 * =============================================================== */
function route(method, path, query, body, token, ua) {
  sheetSetup(); // pastikan struktur + admin default ada (idempotent, murah)

  if (method === 'GET' && path === '/') {
    return ok({ message: 'SIABSENSI Backend aktif (Google Apps Script). Login lewat aplikasi.', waktu: new Date().toISOString() });
  }

  /* --- publik --- */
  if (method === 'GET' && path === '/api/public/sekolah') {
    const s = getSettings();
    return ok({ namaSekolah: s.namaSekolah, alamatSekolah: s.alamatSekolah, logoUrl: s.logoUrl, tahunPelajaran: s.tahunPelajaran, semester: s.semester });
  }
  if (method === 'GET' && path === '/api/server-time') {
    const p = jakartaParts(new Date());
    return ok({ iso: new Date().toISOString(), tanggal: p.isoDate, hari: p.hari, jam: p.jam, timezone: 'Asia/Jakarta' });
  }

  /* --- auth --- */
  if (method === 'POST' && path === '/api/auth/login') return handleLogin(body, ua);
  if (method === 'POST' && path === '/api/auth/logout') {
    const g = requireRole(token, null); if (g.error) return g.error;
    appendLog(g.session.username, 'LOGOUT', '', ua);
    destroySession(token);
    return ok({ message: 'Berhasil logout.' });
  }
  if (method === 'GET' && path === '/api/auth/me') {
    const g = requireRole(token, null); if (g.error) return g.error;
    if (g.session.role === 'siswa') {
      const u = readSiswa().filter(x => x.idSiswa === g.session.sub)[0];
      if (!u) return fail(404, 'Akun tidak ditemukan.');
      return ok({ user: safeSiswa(u) });
    }
    const a = readAdmins().filter(x => x.idAdmin === g.session.sub)[0];
    if (!a) return fail(404, 'Akun tidak ditemukan.');
    return ok({ user: safeAdmin(a) });
  }
  if (method === 'POST' && path === '/api/auth/change-password') return handleChangePassword(body, token, ua);

  /* --- siswa --- */
  if (method === 'GET' && path === '/api/siswa/dashboard') return handleSiswaDashboard(token);
  if (method === 'GET' && path === '/api/siswa/riwayat') return handleSiswaRiwayat(query, token);
  if (method === 'POST' && path === '/api/siswa/absen') return handleSiswaAbsen(body, token, ua);

  /* --- admin: statistik & monitoring --- */
  if (method === 'GET' && path === '/api/admin/stats') return (guardAdmin(token) || handleAdminStats());
  if (method === 'GET' && path === '/api/admin/absensi') return guardAdmin(token) || handleAdminAbsensiList(query);
  let m = path.match(/^\/api\/admin\/absensi\/([^\/]+)$/);
  if (method === 'PUT' && m) return guardAdmin(token) || handleAdminAbsensiUpdate(decodeURIComponent(m[1]), body, token, ua);
  if (method === 'POST' && path === '/api/admin/absensi/auto-alpa') return guardAdmin(token) || handleAutoAlpa(body, token, ua);

  /* --- admin: siswa --- */
  if (method === 'GET' && path === '/api/admin/siswa') return guardAdmin(token) || handleSiswaList(query);
  if (method === 'POST' && path === '/api/admin/siswa') return guardAdmin(token) || handleSiswaCreate(body, token, ua);
  m = path.match(/^\/api\/admin\/siswa\/([^\/]+)$/);
  if (method === 'PUT' && m) return guardAdmin(token) || handleSiswaUpdate(decodeURIComponent(m[1]), body, token, ua);
  if (method === 'DELETE' && m) return guardAdmin(token) || handleSiswaDelete(decodeURIComponent(m[1]), token, ua);
  m = path.match(/^\/api\/admin\/siswa\/([^\/]+)\/reset-password$/);
  if (method === 'POST' && m) return guardAdmin(token) || handleSiswaResetPassword(decodeURIComponent(m[1]), token, ua);
  if (method === 'POST' && path === '/api/admin/siswa/import') return guardAdmin(token) || handleSiswaImport(body, token, ua);
  if (method === 'GET' && path === '/api/admin/siswa/export.csv') return guardAdmin(token) || handleSiswaExportCSV();

  /* --- admin: laporan --- */
  if (method === 'GET' && path === '/api/admin/report') return guardAdmin(token) || handleReport(query, false);
  if (method === 'GET' && path === '/api/admin/report.csv') return guardAdmin(token) || handleReport(query, true);

  /* --- admin: pengaturan --- */
  if (method === 'GET' && path === '/api/admin/pengaturan') return guardAdmin(token) || ok({ settings: getSettings() });
  if (method === 'PUT' && path === '/api/admin/pengaturan') return guardAdmin(token) || handlePengaturanPut(body, token, ua);
  if (method === 'POST' && path === '/api/admin/pengaturan/logo') return guardAdmin(token) || handleLogoUpload(body, token, ua);

  /* --- admin: sheets (mode Google: langsung) --- */
  if (method === 'POST' && path === '/api/admin/sheets/test') return guardAdmin(token) || handleSheetsTest();
  if (method === 'POST' && path === '/api/admin/sheets/setup') return guardAdmin(token) || (sheetSetup(), appendLog('admin', 'SETUP_SHEETS', 'Struktur sheet dibuat/diverifikasi', ua), ok({ result: { ok: true, message: '5 sheet (DATA_SISWA, ABSENSI, PENGATURAN, ADMIN, LOG_AKTIVITAS) dibuat/diverifikasi.' } }));
  if (method === 'POST' && path === '/api/admin/sheets/sync-siswa') return guardAdmin(token) || ok({ message: 'Data siswa sudah langsung dibaca dari Google Sheets — tidak perlu sinkronisasi.', created: 0, updated: 0, errors: [] });

  /* --- admin: akun admin & log --- */
  if (method === 'GET' && path === '/api/admin/admins') return guardAdmin(token) || handleAdminsList();
  if (method === 'POST' && path === '/api/admin/admins') return guardAdmin(token) || handleAdminsCreate(body, token, ua);
  m = path.match(/^\/api\/admin\/admins\/([^\/]+)\/toggle-status$/);
  if (method === 'POST' && m) return guardAdmin(token) || handleAdminsToggle(decodeURIComponent(m[1]), token, ua);
  if (method === 'GET' && path === '/api/admin/logs') return guardAdmin(token) || handleLogs(query);

  return fail(404, 'Endpoint tidak ditemukan: ' + method + ' ' + path);
}
function guardAdmin(token) {
  const g = requireRole(token, 'admin');
  return g.error ? g.error : null;
}

/* =================================================================
 * AUTH
 * =============================================================== */
function handleLogin(body, ua) {
  const username = String((body && body.username) || '').trim();
  const password = String((body && body.password) || '');
  if (!username || !password) return fail(400, 'Username dan password wajib diisi.');
  if (!rateLimit('login_' + username.toLowerCase(), 20, 300)) return fail(429, 'Terlalu banyak percobaan. Coba lagi beberapa menit.');

  const siswaList = readSiswa();
  const uSiswa = siswaList.filter(s => s.username.toLowerCase() === username.toLowerCase())[0];
  const adminList = readAdmins();
  const uAdmin = adminList.filter(a => a.username.toLowerCase() === username.toLowerCase())[0];
  const account = uSiswa || uAdmin;
  if (!account || !verifyPassword(password, account.passwordHash)) {
    appendLog(username.slice(0, 40), 'LOGIN_GAGAL', 'Username/password salah', ua);
    return fail(401, 'Username atau password salah.');
  }
  if (account.statusAkun !== 'AKTIF') return fail(403, 'Akun Anda nonaktif. Hubungi administrator sekolah.');
  const role = uSiswa ? 'siswa' : 'admin';
  const payload = { sub: uSiswa ? uSiswa.idSiswa : uAdmin.idAdmin, role: role, username: account.username, nis: uSiswa ? uSiswa.nis : null };
  const token = createSession(payload);
  appendLog(account.username, 'LOGIN', role === 'admin' ? 'Login administrator' : 'Login siswa', ua);
  return ok({ token: token, user: uSiswa ? safeSiswa(uSiswa) : safeAdmin(uAdmin) });
}
function handleChangePassword(body, token, ua) {
  const g = requireRole(token, null); if (g.error) return g.error;
  const passwordLama = String((body && body.passwordLama) || '');
  const passwordBaru = String((body && body.passwordBaru) || '');
  if (!passwordLama || !passwordBaru) return fail(400, 'Password lama dan password baru wajib diisi.');
  if (passwordBaru.length < 6) return fail(400, 'Password baru minimal 6 karakter.');
  if (passwordBaru.length > 128) return fail(400, 'Password terlalu panjang.');
  const s = g.session;
  if (s.role === 'siswa') {
    const u = readSiswa().filter(x => x.idSiswa === s.sub)[0]; if (!u) return fail(404, 'Akun tidak ditemukan.');
    if (!verifyPassword(passwordLama, u.passwordHash)) return fail(401, 'Password lama salah.');
    u.passwordHash = hashPassword(passwordBaru); writeSiswaRow(u.rowIndex, u);
  } else {
    const a = readAdmins().filter(x => x.idAdmin === s.sub)[0]; if (!a) return fail(404, 'Akun tidak ditemukan.');
    if (!verifyPassword(passwordLama, a.passwordHash)) return fail(401, 'Password lama salah.');
    const sh = ensureSheet('ADMIN', HDR.ADMIN);
    sh.getRange(a.rowIndex, 3).setValue(hashPassword(passwordBaru));
  }
  appendLog(s.username, 'UBAH_PASSWORD', 'Password berhasil diubah', ua);
  return ok({ message: 'Password berhasil diubah.' });
}

/* =================================================================
 * SISWA
 * =============================================================== */
function studentRekap(rows, nis) {
  const mine = rows.filter(r => String(r.nis) === String(nis));
  const hitung = st => mine.filter(r => r.statusKehadiran === st).length;
  return { hadir: hitung('HADIR'), terlambat: hitung('TERLAMBAT'), izin: hitung('IZIN'), sakit: hitung('SAKIT'), alpa: hitung('ALPA'), dinas: hitung('DINAS SEKOLAH'), totalHari: mine.length };
}
function handleSiswaDashboard(token) {
  const g = requireRole(token, 'siswa'); if (g.error) return g.error;
  const u = readSiswa().filter(x => x.idSiswa === g.session.sub)[0];
  if (!u) return fail(404, 'Akun tidak ditemukan.');
  const p = jakartaParts(new Date());
  const rows = readAbsensi();
  const rec = rows.filter(a => String(a.nis) === String(u.nis) && a.tanggal === p.isoDate)[0] || null;
  const s = getSettings();
  const holiday = (s.holidays || []).filter(h => h.tanggal === p.isoDate)[0] || null;
  return ok({
    user: safeSiswa(u), waktu: p, hariLibur: holiday, hariIni: rec,
    sudahMasuk: !!(rec && rec.jamMasuk), sudahPulang: !!(rec && rec.jamPulang),
    rekap: studentRekap(rows, u.nis),
    pengaturan: {
      radiusAbsensi: s.radiusAbsensi, akurasiGpsMax: s.akurasiGpsMax,
      latitudeSekolah: s.latitudeSekolah, longitudeSekolah: s.longitudeSekolah,
      jamMulaiAbsen: s.jamMulaiAbsen, batasTerlambat: s.batasTerlambat, akhirAbsenMasuk: s.akhirAbsenMasuk,
      jamMulaiPulang: s.jamMulaiPulang, akhirAbsenPulang: s.akhirAbsenPulang
    }
  });
}
function handleSiswaRiwayat(query, token) {
  const g = requireRole(token, 'siswa'); if (g.error) return g.error;
  const u = readSiswa().filter(x => x.idSiswa === g.session.sub)[0];
  if (!u) return fail(404, 'Akun tidak ditemukan.');
  const limit = Math.min(Number(query.limit) || 60, 366);
  const rows = readAbsensi()
    .filter(a => String(a.nis) === String(u.nis))
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal))
    .slice(0, limit)
    .map(a => Object.assign({}, a, { fotoMasuk: a.fotoMasuk || null, fotoPulang: a.fotoPulang || null }));
  return ok({ rows: rows, rekap: studentRekap(rows, u.nis) });
}
function saveSelfieToDrive(dataUrl, baseName) {
  const m = /^data:image\/(jpeg|jpg|png);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('Format foto tidak valid (harus JPEG/PNG dari kamera).');
  const ext = m[1] === 'png' ? 'png' : 'jpg';
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 4 * 1024 * 1024) throw new Error('Ukuran foto terlalu besar (maks 4 MB).');
  const filename = baseName + '-' + Date.now() + '.' + ext;
  const blob = Utilities.newBlob(bytes, 'image/' + (ext === 'jpg' ? 'jpeg' : 'png'), filename);
  const file = DriveApp.getFolderById(FOLDER_ID).createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return { url: 'https://drive.google.com/uc?export=view&id=' + file.getId(), fileId: file.getId() };
}
function handleSiswaAbsen(body, token, ua) {
  const g = requireRole(token, 'siswa'); if (g.error) return g.error;
  const s = getSettings();
  const tipe = String((body && body.tipe) || '');
  if (['masuk', 'pulang'].indexOf(tipe) < 0) return fail(400, 'Tipe absensi tidak valid.');
  const lat = Number(body.latitude), lng = Number(body.longitude), acc = Number(body.akurasi);
  if (!isFinite(lat) || !isFinite(lng)) return fail(400, 'Koordinat GPS tidak valid. Izinkan akses lokasi lalu coba lagi.');
  if (!isFinite(acc)) return fail(400, 'Akurasi GPS tidak terbaca. Pastikan GPS aktif dengan mode akurasi tinggi.');
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return fail(400, 'Koordinat di luar rentang valid.');
  if (acc < 0 || acc > 5000) return fail(400, 'Akurasi GPS tidak wajar. Pastikan lokasi asli (mode akurasi tinggi).');
  const foto = String(body.foto || '');
  if (!foto.startsWith('data:image/')) return fail(400, 'Selfie wajib diambil langsung dari kamera.');

  const u = readSiswa().filter(x => x.idSiswa === g.session.sub)[0];
  if (!u) return fail(404, 'Akun siswa tidak ditemukan.');
  if (u.statusAkun !== 'AKTIF') return fail(403, 'Akun Anda nonaktif. Hubungi administrator.');

  const p = jakartaParts(new Date());
  const holiday = (s.holidays || []).filter(h => h.tanggal === p.isoDate)[0];
  if (holiday) return fail(403, 'Hari ini adalah hari libur (' + (holiday.keterangan || holiday.tanggal) + '). Absensi tidak dibuka.');

  if (acc > s.akurasiGpsMax) return fail(422, 'Akurasi GPS belum mencukupi (±' + Math.round(acc) + ' m, maksimal ±' + s.akurasiGpsMax + ' m). Pindah ke area terbuka.', { akurasi: acc });

  const jarak = haversineMeters(lat, lng, s.latitudeSekolah, s.longitudeSekolah);
  if (jarak > s.radiusAbsensi) {
    appendLog(u.username, 'ABSEN_DITOLAK_JARAK', 'Di luar radius: ' + Math.round(jarak) + ' m (maks ' + s.radiusAbsensi + ' m)', ua);
    return fail(403, 'Anda berada di luar radius sekolah (' + Math.round(jarak) + ' m dari titik sekolah, maksimal ' + s.radiusAbsensi + ' m). Absensi ditolak.', { jarak: Math.round(jarak), radius: s.radiusAbsensi });
  }

  const menitSekarang = jamInt(p.jam);
  const allRows = readAbsensi();
  const rec = allRows.filter(a => String(a.nis) === String(u.nis) && a.tanggal === p.isoDate)[0] || null;
  const rowIndex = rec ? findAbsensiRowIndex(u.nis, p.isoDate) : -1;

  if (tipe === 'masuk') {
    if (menitSekarang < jamInt(s.jamMulaiAbsen)) return fail(403, 'Absen masuk dibuka mulai pukul ' + s.jamMulaiAbsen + ' WIB.');
    if (menitSekarang > jamInt(s.akhirAbsenMasuk)) return fail(403, 'Absen masuk sudah ditutup (batas ' + s.akhirAbsenMasuk + ' WIB).');
    if (rec && rec.jamMasuk) return fail(409, 'Anda sudah absen masuk hari ini pukul ' + rec.jamMasuk + ' WIB.', { sudahMasuk: true, jamMasuk: rec.jamMasuk });
    const terlambat = menitSekarang > jamInt(s.batasTerlambat);
    const status = terlambat ? 'TERLAMBAT' : 'HADIR';
    const base = rec || {
      id: randomId('ABS'), tanggal: p.isoDate, hari: p.hari, nis: u.nis, namaSiswa: u.namaLengkap, kelas: u.kelas,
      jamMasuk: null, jamPulang: null, statusKehadiran: status, keterangan: '',
      latMasuk: null, lngMasuk: null, akurasiMasuk: null, jarakMasuk: null, fotoMasuk: null,
      latPulang: null, lngPulang: null, akurasiPulang: null, jarakPulang: null, fotoPulang: null,
      statusVerifikasi: 'TERVERIFIKASI'
    };
    base.jamMasuk = p.jam; base.statusKehadiran = status;
    base.keterangan = terlambat ? ('Terlambat (batas ' + s.batasTerlambat + ' WIB)') : '';
    base.latMasuk = lat; base.lngMasuk = lng; base.akurasiMasuk = Math.round(acc); base.jarakMasuk = Math.round(jarak);
    base.statusVerifikasi = 'TERVERIFIKASI';
    const saved = saveSelfieToDrive(foto, base.id + '-masuk');
    base.fotoMasuk = saved.url;
    if (rowIndex > 0) writeAbsensiRow(rowIndex, base); else appendAbsensiRow(base);
    appendLog(u.username, 'ABSEN_MASUK', status + ' • jarak ' + Math.round(jarak) + ' m • ±' + Math.round(acc) + ' m', ua);
    return ok({
      message: 'Absen masuk berhasil disimpan.',
      data: { tanggal: p.isoDate, hari: p.hari, jam: p.jam, status: status, jarak: Math.round(jarak), akurasi: Math.round(acc), fotoUrl: base.fotoMasuk, sinkronSheets: true, sinkronPesan: 'Tersimpan langsung di Google Sheets + Drive' }
    });
  }

  // ---- ABSEN PULANG ----
  if (menitSekarang < jamInt(s.jamMulaiPulang)) return fail(403, 'Absen pulang dibuka mulai pukul ' + s.jamMulaiPulang + ' WIB.');
  if (menitSekarang > jamInt(s.akhirAbsenPulang)) return fail(403, 'Absen pulang sudah ditutup (batas ' + s.akhirAbsenPulang + ' WIB).');
  if (!rec || !rec.jamMasuk) return fail(409, 'Anda belum absen masuk hari ini. Absen pulang hanya bisa dilakukan setelah absen masuk.');
  if (rec.jamPulang) return fail(409, 'Anda sudah absen pulang hari ini pukul ' + rec.jamPulang + ' WIB.', { sudahPulang: true, jamPulang: rec.jamPulang });

  rec.jamPulang = p.jam; rec.latPulang = lat; rec.lngPulang = lng; rec.akurasiPulang = Math.round(acc); rec.jarakPulang = Math.round(jarak);
  const savedP = saveSelfieToDrive(foto, rec.id + '-pulang');
  rec.fotoPulang = savedP.url;
  writeAbsensiRow(rowIndex, rec);
  appendLog(u.username, 'ABSEN_PULANG', 'jarak ' + Math.round(jarak) + ' m • ±' + Math.round(acc) + ' m', ua);
  return ok({
    message: 'Absen pulang berhasil disimpan.',
    data: { tanggal: p.isoDate, hari: p.hari, jam: p.jam, status: rec.statusKehadiran, jarak: Math.round(jarak), akurasi: Math.round(acc), fotoUrl: rec.fotoPulang, sinkronSheets: true, sinkronPesan: 'Tersimpan langsung di Google Sheets + Drive' }
  });
}
function appendAbsensiRow(a) {
  const sh = ensureSheet('ABSENSI', HDR.ABSENSI);
  sh.appendRow([
    a.id, a.tanggal, a.hari, a.nis, a.namaSiswa, a.kelas, a.jamMasuk || '', a.jamPulang || '',
    a.statusKehadiran, a.keterangan || '',
    a.latMasuk === null ? '' : a.latMasuk, a.lngMasuk === null ? '' : a.lngMasuk, a.akurasiMasuk === null ? '' : a.akurasiMasuk, a.jarakMasuk === null ? '' : a.jarakMasuk, a.fotoMasuk || '',
    a.latPulang === null ? '' : a.latPulang, a.lngPulang === null ? '' : a.lngPulang, a.akurasiPulang === null ? '' : a.akurasiPulang, a.jarakPulang === null ? '' : a.jarakPulang, a.fotoPulang || '',
    a.statusVerifikasi || ''
  ]);
}

/* =================================================================
 * ADMIN — STATISTIK & MONITORING
 * =============================================================== */
const STATUS_ENUM = ['HADIR', 'TERLAMBAT', 'IZIN', 'SAKIT', 'ALPA', 'DINAS SEKOLAH'];
function handleAdminStats() {
  const p = jakartaParts(new Date());
  const siswaList = readSiswa();
  const aktif = siswaList.filter(s => s.statusAkun === 'AKTIF');
  const rows = readAbsensi();
  const todayRows = rows.filter(a => a.tanggal === p.isoDate);
  const hitung = st => todayRows.filter(r => r.statusKehadiran === st).length;
  const hadir = hitung('HADIR'), terlambat = hitung('TERLAMBAT'), izin = hitung('IZIN'), sakit = hitung('SAKIT'), alpa = hitung('ALPA'), dinas = hitung('DINAS SEKOLAH');
  const belum = Math.max(0, aktif.length - todayRows.length);
  const sudahPulang = todayRows.filter(r => r.jamPulang).length;

  const trend = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const iso = jakartaParts(d).isoDate;
    const dayRows = rows.filter(a => a.tanggal === iso);
    const cnt = st => dayRows.filter(r => r.statusKehadiran === st).length;
    trend.push({ tanggal: iso, label: iso.slice(8, 10) + '/' + iso.slice(5, 7), hadir: cnt('HADIR'), terlambat: cnt('TERLAMBAT'), izin: cnt('IZIN'), sakit: cnt('SAKIT'), alpa: cnt('ALPA'), dinas: cnt('DINAS SEKOLAH') });
  }
  const kelasMap = {};
  aktif.forEach(s => { kelasMap[s.kelas] = kelasMap[s.kelas] || { kelas: s.kelas, total: 0, hadir: 0, terlambat: 0, izin: 0, sakit: 0, alpa: 0 }; kelasMap[s.kelas].total++; });
  todayRows.forEach(r => {
    const k = kelasMap[r.kelas] || (kelasMap[r.kelas] = { kelas: r.kelas, total: 0, hadir: 0, terlambat: 0, izin: 0, sakit: 0, alpa: 0 });
    if (r.statusKehadiran === 'HADIR') k.hadir++;
    else if (r.statusKehadiran === 'TERLAMBAT') k.terlambat++;
    else if (r.statusKehadiran === 'IZIN') k.izin++;
    else if (r.statusKehadiran === 'SAKIT') k.sakit++;
    else if (r.statusKehadiran === 'ALPA') k.alpa++;
  });
  const perKelas = Object.keys(kelasMap).sort().map(k => kelasMap[k]);
  const last30 = {}; trend.forEach(t => { last30[t.tanggal] = true; });
  const rows30 = rows.filter(a => last30[a.tanggal]);
  const baik = rows30.filter(r => ['HADIR', 'TERLAMBAT', 'DINAS SEKOLAH'].indexOf(r.statusKehadiran) >= 0).length;
  const persenKehadiran = rows30.length ? Math.round((baik / rows30.length) * 100) : 100;

  return ok({
    tanggal: p.isoDate, hari: p.hari,
    totalSiswa: aktif.length, hadir: hadir, terlambat: terlambat, izin: izin, sakit: sakit, alpa: alpa, dinas: dinas, belum: belum, sudahPulang: sudahPulang,
    persenKehadiran: persenKehadiran, trend: trend, perKelas: perKelas, sheetsTerhubung: true
  });
}
function handleAdminAbsensiList(query) {
  const p = jakartaParts(new Date());
  let rows = readAbsensi().filter(a => a.tanggal === String(query.tanggal || p.isoDate));
  if (query.kelas) rows = rows.filter(r => r.kelas === query.kelas);
  if (query.status) rows = rows.filter(r => r.statusKehadiran === query.status);
  if (query.q) {
    const n = String(query.q).toLowerCase();
    rows = rows.filter(r => [r.namaSiswa, r.nis, r.kelas].join(' ').toLowerCase().indexOf(n) >= 0);
  }
  rows.sort((a, b) => String(b.jamMasuk || '').localeCompare(String(a.jamMasuk || '')));
  return ok({
    tanggal: query.tanggal || p.isoDate,
    rows: rows.slice(0, 1000).map(r => Object.assign({}, r, { fotoMasukTampil: r.fotoMasuk, fotoPulangTampil: r.fotoPulang }))
  });
}
function handleAdminAbsensiUpdate(id, body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const rows = readAbsensi();
  const rec = rows.filter(a => a.id === id)[0];
  if (!rec) return fail(404, 'Data absensi tidak ditemukan.');
  const rowIndex = findAbsensiRowIndex(rec.nis, rec.tanggal);
  if (rowIndex < 2) return fail(404, 'Baris absensi tidak ditemukan di sheet.');
  if (body.statusKehadiran !== undefined) {
    if (STATUS_ENUM.indexOf(String(body.statusKehadiran)) < 0) return fail(400, 'Status tidak valid.');
    rec.statusKehadiran = String(body.statusKehadiran);
  }
  if (body.keterangan !== undefined) rec.keterangan = String(body.keterangan).slice(0, 300);
  writeAbsensiRow(rowIndex, rec);
  appendLog(g.session.username, 'UBAH_STATUS_ABSENSI', rec.nis + ' ' + rec.tanggal + ' → ' + rec.statusKehadiran, ua);
  return ok({ message: 'Data absensi diperbarui.', row: rec });
}
function handleAutoAlpa(body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const iso = String((body && body.tanggal) || jakartaParts(new Date()).isoDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return fail(400, 'Format tanggal harus YYYY-MM-DD.');
  const s = getSettings();
  if ((s.holidays || []).some(h => h.tanggal === iso)) return fail(400, 'Tanggal tersebut hari libur.');
  const wd = hariIdDate(iso);
  if (wd === 'Minggu') return fail(400, 'Hari Minggu tidak dibuat ALPA otomatis.');
  const existing = {};
  readAbsensi().filter(a => a.tanggal === iso).forEach(a => { existing[String(a.nis)] = true; });
  let created = 0;
  readSiswa().filter(x => x.statusAkun === 'AKTIF').forEach(st => {
    if (existing[String(st.nis)]) return;
    appendAbsensiRow({ id: randomId('ABS'), tanggal: iso, hari: wd, nis: st.nis, namaSiswa: st.namaLengkap, kelas: st.kelas, jamMasuk: null, jamPulang: null, statusKehadiran: 'ALPA', keterangan: 'ALPA otomatis (tidak ada catatan kehadiran)', latMasuk: null, lngMasuk: null, akurasiMasuk: null, jarakMasuk: null, fotoMasuk: null, latPulang: null, lngPulang: null, akurasiPulang: null, jarakPulang: null, fotoPulang: null, statusVerifikasi: '-' });
    created++;
  });
  appendLog(g.session.username, 'AUTO_ALPA', created + ' siswa ditandai ALPA untuk ' + iso, ua);
  return ok({ message: created + ' siswa ditandai ALPA untuk ' + iso + '.', created: created });
}

/* =================================================================
 * ADMIN — MANAJEMEN SISWA
 * =============================================================== */
function publicSiswa(s) {
  return { idSiswa: s.idSiswa, nis: s.nis, nisn: s.nisn, namaLengkap: s.namaLengkap, username: s.username, kelas: s.kelas, jurusan: s.jurusan, noHp: s.noHp, fotoReferensi: s.fotoReferensi, statusAkun: s.statusAkun };
}
function handleSiswaList(query) {
  let rows = readSiswa();
  if (query.kelas) rows = rows.filter(s => s.kelas === query.kelas);
  if (query.q) {
    const n = String(query.q).toLowerCase();
    rows = rows.filter(s => [s.namaLengkap, s.nis, s.nisn, s.kelas, s.username].join(' ').toLowerCase().indexOf(n) >= 0);
  }
  rows.sort((a, b) => String(a.kelas).localeCompare(String(b.kelas)) || String(a.namaLengkap).localeCompare(String(b.namaLengkap)));
  const kelasList = []; readSiswa().forEach(s => { if (kelasList.indexOf(s.kelas) < 0) kelasList.push(s.kelas); });
  kelasList.sort();
  return ok({ rows: rows.map(publicSiswa), kelasList: kelasList, total: rows.length });
}
function validateSiswaPayload(body, partial) {
  const out = {};
  const str = (k, label, max) => {
    if (body[k] === undefined) return undefined;
    const t = String(body[k]).trim();
    if (!t) return partial ? undefined : (label + ' wajib diisi.');
    if (t.length > (max || 120)) return label + ' terlalu panjang.';
    return t;
  };
  const nama = str('namaLengkap', 'Nama lengkap');
  if (typeof nama === 'string' && /wajib diisi|terlalu panjang/.test(nama) && !partial) return { error: 'Nama lengkap wajib diisi.' };
  if (typeof nama === 'string') out.namaLengkap = nama; else if (!partial && body.namaLengkap !== undefined) return { error: nama }; else if (!partial && body.namaLengkap === undefined) return { error: 'Nama lengkap wajib diisi.' };

  const nis = body.nis === undefined ? undefined : String(body.nis).trim();
  if (!partial && !nis) return { error: 'NIS wajib diisi.' };
  if (typeof nis === 'string' && nis) { if (!/^[0-9A-Za-z.-]{3,20}$/.test(nis)) return { error: 'NIS tidak valid.' }; out.nis = nis; }

  if (body.nisn !== undefined) { const v = String(body.nisn).trim(); if (v && !/^[0-9A-Za-z.-]{3,20}$/.test(v)) return { error: 'NISN tidak valid.' }; out.nisn = v; }
  else if (!partial) out.nisn = '';

  const kelas = str('kelas', 'Kelas', 40);
  if (typeof kelas === 'string' && /wajib diisi/.test(kelas)) { if (!partial) return { error: 'Kelas wajib diisi.' }; } else if (typeof kelas === 'string') out.kelas = kelas;
  else if (!partial) return { error: 'Kelas wajib diisi.' };

  if (body.jurusan !== undefined) out.jurusan = String(body.jurusan).trim().slice(0, 60); else if (!partial) out.jurusan = '';

  if (body.noHp !== undefined) { const v = String(body.noHp).trim(); if (v && !/^[0-9+()\-\s]{6,20}$/.test(v)) return { error: 'Nomor HP tidak valid.' }; out.noHp = v; } else if (!partial) out.noHp = '';

  if (body.username !== undefined) { const v = String(body.username).trim(); if (v && !/^[A-Za-z0-9._-]{3,40}$/.test(v)) return { error: 'Username hanya huruf/angka/titik/underscore (3-40 karakter).' }; out.username = v; }

  if (body.statusAkun !== undefined) { const v = String(body.statusAkun).trim().toUpperCase(); if (['AKTIF', 'NONAKTIF'].indexOf(v) < 0) return { error: 'Status akun harus AKTIF atau NONAKTIF.' }; out.statusAkun = v; }

  return { value: out };
}
function handleSiswaCreate(body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const v = validateSiswaPayload(body || {}, false);
  if (v.error) return fail(400, v.error);
  const data = v.value;
  data.username = data.username || String(data.nis);
  const list = readSiswa();
  if (list.some(s => s.username.toLowerCase() === data.username.toLowerCase())) return fail(409, 'Username sudah dipakai.');
  if (list.some(s => String(s.nis) === String(data.nis))) return fail(409, 'NIS sudah terdaftar.');
  const password = (body.password && String(body.password).length >= 6) ? String(body.password) : DEFAULT_SISWA_PW;
  const row = { idSiswa: randomId('SIS'), nis: data.nis, nisn: data.nisn || '', namaLengkap: data.namaLengkap, username: data.username, passwordHash: hashPassword(password), kelas: data.kelas, jurusan: data.jurusan || '', noHp: data.noHp || '', fotoReferensi: null, statusAkun: data.statusAkun || 'AKTIF' };
  const sh = ensureSheet('DATA_SISWA', HDR.DATA_SISWA);
  sh.appendRow([row.idSiswa, row.nis, row.nisn, row.namaLengkap, row.username, row.passwordHash, row.kelas, row.jurusan, row.noHp, '', row.statusAkun]);
  appendLog(g.session.username, 'TAMBAH_SISWA', row.namaLengkap + ' (' + row.nis + ')', ua);
  return ok({ message: 'Siswa ditambahkan.', row: publicSiswa(row), passwordAwal: body.password ? undefined : password });
}
function handleSiswaUpdate(id, body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const list = readSiswa();
  const row = list.filter(s => s.idSiswa === id)[0];
  if (!row) return fail(404, 'Siswa tidak ditemukan.');
  const v = validateSiswaPayload(body || {}, true);
  if (v.error) return fail(400, v.error);
  const data = v.value;
  if (data.username && list.some(s => s.idSiswa !== row.idSiswa && s.username.toLowerCase() === data.username.toLowerCase())) return fail(409, 'Username sudah dipakai.');
  if (data.nis && list.some(s => s.idSiswa !== row.idSiswa && String(s.nis) === String(data.nis))) return fail(409, 'NIS sudah dipakai.');
  for (const k in data) row[k] = data[k];
  writeSiswaRow(row.rowIndex, row);
  appendLog(g.session.username, 'UBAH_SISWA', row.namaLengkap + ' (' + row.nis + ')', ua);
  return ok({ message: 'Data siswa diperbarui.', row: publicSiswa(row) });
}
function handleSiswaDelete(id, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const list = readSiswa();
  const row = list.filter(s => s.idSiswa === id)[0];
  if (!row) return fail(404, 'Siswa tidak ditemukan.');
  row.statusAkun = 'NONAKTIF';
  writeSiswaRow(row.rowIndex, row);
  appendLog(g.session.username, 'NONAKTIFKAN_SISWA', row.namaLengkap + ' (' + row.nis + ')', ua);
  return ok({ message: 'Akun siswa dinonaktifkan. Riwayat absensi tetap tersimpan.' });
}
function handleSiswaResetPassword(id, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const list = readSiswa();
  const row = list.filter(s => s.idSiswa === id)[0];
  if (!row) return fail(404, 'Siswa tidak ditemukan.');
  const baru = 'siswa' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  row.passwordHash = hashPassword(baru);
  writeSiswaRow(row.rowIndex, row);
  appendLog(g.session.username, 'RESET_PASSWORD', row.namaLengkap + ' (' + row.nis + ')', ua);
  return ok({ message: 'Password direset.', passwordBaru: baru });
}
function handleSiswaImport(body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const rows = (body && body.rows) || [];
  if (!Array.isArray(rows) || rows.length === 0) return fail(400, 'Tidak ada data untuk diimpor.');
  if (rows.length > 2000) return fail(400, 'Maksimal 2000 baris per impor.');
  const list = readSiswa();
  let created = 0, updated = 0; const errors = [];
  rows.forEach((r, i) => {
    const line = i + 2;
    const nama = String(r.nama_lengkap || r.namaLengkap || r.nama || '').trim();
    const nis = String(r.nis || '').trim();
    const kelas = String(r.kelas || '').trim();
    if (!nama || !nis || !kelas) { errors.push('Baris ' + line + ': nama/NIS/kelas kosong'); return; }
    const payload = { nis: nis, nisn: String(r.nisn || '').trim(), namaLengkap: nama, username: String(r.username || nis).trim(), kelas: kelas, jurusan: String(r.jurusan || '').trim(), noHp: String(r.no_hp || r.noHp || '').trim() };
    const existing = list.filter(s => String(s.nis) === nis)[0];
    if (existing) {
      for (const k in payload) if (String(payload[k]).trim() !== '') existing[k] = payload[k];
      writeSiswaRow(existing.rowIndex, existing);
      updated++;
    } else {
      const row = { idSiswa: randomId('SIS'), nis: payload.nis, nisn: payload.nisn, namaLengkap: payload.namaLengkap, username: payload.username, passwordHash: hashPassword(DEFAULT_SISWA_PW), kelas: payload.kelas, jurusan: payload.jurusan, noHp: payload.noHp, fotoReferensi: null, statusAkun: 'AKTIF' };
      ensureSheet('DATA_SISWA', HDR.DATA_SISWA).appendRow([row.idSiswa, row.nis, row.nisn, row.namaLengkap, row.username, row.passwordHash, row.kelas, row.jurusan, row.noHp, '', row.statusAkun]);
      list.push(Object.assign({ rowIndex: -1 }, row));
      created++;
    }
  });
  appendLog(g.session.username, 'IMPORT_SISWA', '+' + created + ' baru, ' + updated + ' diperbarui, ' + errors.length + ' gagal', ua);
  return ok({ message: 'Impor selesai: ' + created + ' siswa baru, ' + updated + ' diperbarui, ' + errors.length + ' baris dilewati.', created: created, updated: updated, errors: errors.slice(0, 50) });
}
function handleSiswaExportCSV() {
  const headers = ['NIS', 'NISN', 'Nama Lengkap', 'Username', 'Kelas', 'Jurusan', 'No HP', 'Status Akun'];
  const rows = readSiswa().map(s => [s.nis, s.nisn, s.namaLengkap, s.username, s.kelas, s.jurusan, s.noHp, s.statusAkun]);
  return ok({ csv: '﻿' + toCSV(headers, rows), filename: 'data-siswa-sma1muntilan.csv' });
}

/* =================================================================
 * ADMIN — LAPORAN / REKAP
 * =============================================================== */
function filterReportRows(query) {
  let rows = readAbsensi();
  if (query.from) rows = rows.filter(r => r.tanggal >= String(query.from));
  if (query.to) rows = rows.filter(r => r.tanggal <= String(query.to));
  if (query.kelas) rows = rows.filter(r => r.kelas === query.kelas);
  if (query.status) rows = rows.filter(r => r.statusKehadiran === query.status);
  if (query.q) {
    const n = String(query.q).toLowerCase();
    rows = rows.filter(r => [r.namaSiswa, r.nis, r.kelas].join(' ').toLowerCase().indexOf(n) >= 0);
  }
  rows.sort((a, b) => a.tanggal.localeCompare(b.tanggal) || String(a.kelas).localeCompare(String(b.kelas)) || String(a.namaSiswa).localeCompare(String(b.namaSiswa)));
  return rows;
}
function summarizeRows(rows) {
  const sum = { HADIR: 0, TERLAMBAT: 0, IZIN: 0, SAKIT: 0, ALPA: 0, 'DINAS SEKOLAH': 0 };
  rows.forEach(r => { if (sum[r.statusKehadiran] !== undefined) sum[r.statusKehadiran]++; });
  sum.TOTAL = rows.length;
  return sum;
}
function handleReport(query, asCsv) {
  const rows = filterReportRows(query);
  const s = summarizeRows(rows);
  if (!asCsv) {
    return ok({ summary: s, rows: rows.slice(0, 5000), total: rows.length });
  }
  const headers = ['Tanggal', 'Hari', 'NIS', 'Nama Siswa', 'Kelas', 'Jam Masuk', 'Jam Pulang', 'Status Kehadiran', 'Keterangan', 'Latitude Masuk', 'Longitude Masuk', 'Akurasi GPS Masuk (m)', 'Jarak dari Sekolah Masuk (m)', 'Latitude Pulang', 'Longitude Pulang', 'Akurasi GPS Pulang (m)', 'Jarak dari Sekolah Pulang (m)', 'Status Verifikasi'];
  const body = rows.map(r => [r.tanggal, r.hari, r.nis, r.namaSiswa, r.kelas, r.jamMasuk || '-', r.jamPulang || '-', r.statusKehadiran, r.keterangan || '', r.latMasuk === null ? '' : r.latMasuk, r.lngMasuk === null ? '' : r.lngMasuk, r.akurasiMasuk === null ? '' : r.akurasiMasuk, r.jarakMasuk === null ? '' : r.jarakMasuk, r.latPulang === null ? '' : r.latPulang, r.lngPulang === null ? '' : r.lngPulang, r.akurasiPulang === null ? '' : r.akurasiPulang, r.jarakPulang === null ? '' : r.jarakPulang, r.statusVerifikasi || '']);
  body.push([]);
  body.push(['RINGKASAN', '', '', '', '', '', '', 'HADIR:' + s.HADIR + ' TERLAMBAT:' + s.TERLAMBAT + ' IZIN:' + s.IZIN + ' SAKIT:' + s.SAKIT + ' ALPA:' + s.ALPA + ' DINAS:' + s['DINAS SEKOLAH'], 'TOTAL:' + s.TOTAL]);
  const from = query.from || 'awal', to = query.to || 'akhir';
  return ok({ csv: '﻿' + toCSV(headers, body), filename: 'rekap-absensi_' + from + '_sd_' + to + '.csv' });
}

/* =================================================================
 * ADMIN — PENGATURAN
 * =============================================================== */
function validatePengaturan(body) {
  const out = {};
  const str = (k, max) => { if (body[k] !== undefined) { const v = String(body[k]).trim(); if (v.length > (max || 200)) throw new Error(k + ' terlalu panjang'); out[k] = v; } };
  str('namaSekolah', 120); str('alamatSekolah', 200); str('tahunPelajaran', 20); str('semester', 20);
  str('jamMulaiAbsen', 5); str('batasTerlambat', 5); str('akhirAbsenMasuk', 5); str('jamMulaiPulang', 5); str('akhirAbsenPulang', 5);
  ['jamMulaiAbsen', 'batasTerlambat', 'akhirAbsenMasuk', 'jamMulaiPulang', 'akhirAbsenPulang'].forEach(k => {
    if (out[k] !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(out[k])) throw new Error('Format jam ' + k + ' harus HH:MM (24 jam).');
  });
  if (body.latitudeSekolah !== undefined) { const v = Number(body.latitudeSekolah); if (!isFinite(v) || v < -90 || v > 90) throw new Error('Latitude sekolah tidak valid.'); out.latitudeSekolah = v; }
  if (body.longitudeSekolah !== undefined) { const v = Number(body.longitudeSekolah); if (!isFinite(v) || v < -180 || v > 180) throw new Error('Longitude sekolah tidak valid.'); out.longitudeSekolah = v; }
  if (body.radiusAbsensi !== undefined) { const v = Number(body.radiusAbsensi); if (!isFinite(v) || v < 10 || v > 5000) throw new Error('Radius absensi harus 10–5000 meter.'); out.radiusAbsensi = Math.round(v); }
  if (body.akurasiGpsMax !== undefined) { const v = Number(body.akurasiGpsMax); if (!isFinite(v) || v < 10 || v > 1000) throw new Error('Batas akurasi GPS harus 10–1000 meter.'); out.akurasiGpsMax = Math.round(v); }
  if (body.holidays !== undefined) {
    if (!Array.isArray(body.holidays)) throw new Error('Format hari libur tidak valid.');
    out.holidays = body.holidays.slice(0, 60).map(h => ({ tanggal: String(h.tanggal || '').slice(0, 10), keterangan: String(h.keterangan || '').slice(0, 120) })).filter(h => /^\d{4}-\d{2}-\d{2}$/.test(h.tanggal));
  }
  return out;
}
function handlePengaturanPut(body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  let update;
  try { update = validatePengaturan(body || {}); } catch (e) { return fail(400, e.message); }
  const s = getSettings();
  for (const k in update) s[k] = update[k];
  saveSettings(s);
  appendLog(g.session.username, 'UBAH_PENGATURAN', Object.keys(update).join(', '), ua);
  return ok({ message: 'Pengaturan tersimpan.', settings: s });
}
function handleLogoUpload(body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const m = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,(.+)$/.exec(String((body && body.dataUrl) || ''));
  if (!m) return fail(400, 'Format logo harus PNG/JPG/WEBP/SVG.');
  const ext = m[1] === 'svg+xml' ? 'svg' : (m[1] === 'jpeg' ? 'jpg' : m[1]);
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 2 * 1024 * 1024) return fail(400, 'Logo maksimal 2 MB.');
  const filename = 'logo-sekolah-' + Date.now() + '.' + ext;
  const mime = ext === 'svg' ? 'image/svg+xml' : (ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg'));
  const blob = Utilities.newBlob(bytes, mime, filename);
  const file = DriveApp.getFolderById(FOLDER_ID).createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const url = 'https://drive.google.com/uc?export=view&id=' + file.getId();
  const s = getSettings();
  s.logoUrl = url;
  saveSettings(s);
  appendLog(g.session.username, 'UBAH_LOGO', filename, ua);
  return ok({ message: 'Logo sekolah diperbarui.', logoUrl: url });
}
function handleSheetsTest() {
  const result = { ok: true, message: 'Koneksi Google berhasil.', spreadsheet: '', folder: '' };
  try { result.spreadsheet = ss().getName(); } catch (e) { return ok({ result: { ok: false, message: 'Tidak bisa membuka spreadsheet: ' + e } }); }
  try { result.folder = DriveApp.getFolderById(FOLDER_ID).getName(); } catch (e) { result.folder = 'TIDAK ADA AKSES: ' + e; }
  return ok({ result: result });
}

/* =================================================================
 * ADMIN — AKUN ADMIN & LOG
 * =============================================================== */
function handleAdminsList() {
  return ok({ rows: readAdmins().map(a => ({ idAdmin: a.idAdmin, username: a.username, namaAdmin: a.namaAdmin, levelAkses: a.levelAkses, statusAkun: a.statusAkun })) });
}
function handleAdminsCreate(body, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const username = String((body && body.username) || '').trim();
  const namaAdmin = String((body && body.namaAdmin) || '').trim();
  const password = String((body && body.password) || '');
  const levelAkses = ['SUPERADMIN', 'ADMIN', 'OPERATOR'].indexOf(String(body && body.levelAkses)) >= 0 ? String(body.levelAkses) : 'ADMIN';
  if (!username || !namaAdmin || !password) return fail(400, 'Username, nama, dan password wajib diisi.');
  if (password.length < 6) return fail(400, 'Password minimal 6 karakter.');
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) return fail(400, 'Username tidak valid.');
  const list = readAdmins();
  if (list.some(a => a.username.toLowerCase() === username.toLowerCase())) return fail(409, 'Username admin sudah dipakai.');
  const row = { idAdmin: randomId('ADM'), username: username, passwordHash: hashPassword(password), namaAdmin: namaAdmin.slice(0, 120), levelAkses: levelAkses, statusAkun: 'AKTIF' };
  ensureSheet('ADMIN', HDR.ADMIN).appendRow([row.idAdmin, row.username, row.passwordHash, row.namaAdmin, row.levelAkses, row.statusAkun]);
  appendLog(g.session.username, 'TAMBAH_ADMIN', row.username, ua);
  return ok({ message: 'Akun admin dibuat.', row: { idAdmin: row.idAdmin, username: row.username, namaAdmin: row.namaAdmin, levelAkses: row.levelAkses, statusAkun: row.statusAkun } });
}
function handleAdminsToggle(id, token, ua) {
  const g = requireRole(token, 'admin'); if (g.error) return g.error;
  const list = readAdmins();
  const row = list.filter(a => a.idAdmin === id)[0];
  if (!row) return fail(404, 'Admin tidak ditemukan.');
  if (row.idAdmin === g.session.sub) return fail(400, 'Tidak bisa menonaktifkan akun sendiri.');
  const baru = row.statusAkun === 'AKTIF' ? 'NONAKTIF' : 'AKTIF';
  ensureSheet('ADMIN', HDR.ADMIN).getRange(row.rowIndex, 6).setValue(baru);
  appendLog(g.session.username, 'TOGGLE_ADMIN', row.username + ' → ' + baru, ua);
  return ok({ message: 'Akun ' + row.username + ' sekarang ' + baru + '.' });
}
function handleLogs(query) {
  const limit = Math.min(Number(query.limit) || 300, 1000);
  const rows = rowsAsObjects(ensureSheet('LOG_AKTIVITAS', HDR.LOG_AKTIVITAS));
  const mapped = rows.map(r => ({ idLog: String(r.id_log || ''), waktu: strOrDate(r.waktu), username: String(r.username || ''), aktivitas: String(r.aktivitas || ''), keterangan: String(r.keterangan || ''), ipAddress: String(r.ip_address || ''), perangkat: String(r.perangkat || '') }));
  mapped.sort((a, b) => String(b.waktu).localeCompare(String(a.waktu)));
  return ok({ rows: mapped.slice(0, limit) });
}
