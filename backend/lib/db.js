/**
 * lib/db.js — Lapisan data (JSON file) untuk SIA SMA N 1 Muntilan
 * Database lokal = cache operasional yang selalu tersedia.
 * Setiap perubahan absensi juga dimirror ke Google Spreadsheet (via Apps Script) bila URL dikonfigurasi.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DATA_DIR = path.resolve('data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');

/* ---------- util kriptografi ---------- */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
export function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hash] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const calc = crypto.scryptSync(String(password), salt, 64);
    const orig = Buffer.from(hash, 'hex');
    return orig.length === calc.length && crypto.timingSafeEqual(orig, calc);
  } catch { return false; }
}
export function randomId(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}
export function getSecret() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(48).toString('hex'), 'utf8');
  return fs.readFileSync(SECRET_FILE, 'utf8').trim();
}

/* Token stateless HMAC (bertahan walau server restart) */
export function signToken(payload, ttlSeconds = 8 * 3600) {
  const body = { ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const b64 = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}
export function verifyToken(token) {
  try {
    const [b64, sig] = String(token).split('.');
    if (!b64 || !sig) return null;
    const expect = crypto.createHmac('sha256', getSecret()).update(b64).digest('base64url');
    const a = Buffer.from(sig), b = Buffer.from(expect);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const body = JSON.parse(Buffer.from(b64, 'base64url').toString());
    if (!body.exp || body.exp * 1000 < Date.now()) return null;
    return body;
  } catch { return null; }
}

/* ---------- Haversine (meter) ---------- */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/* ---------- waktu Asia/Jakarta ---------- */
const TZ = 'Asia/Jakarta';
export function nowJakarta() { return new Date(); }
export function jakartaParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, weekday: 'long'
  });
  const p = {};
  for (const { type, value } of fmt.formatToParts(date)) if (type !== 'literal') p[type] = value;
  const isoDate = `${p.year}-${p.month}-${p.day}`;
  const jam = `${p.hour}:${p.minute}:${p.second}`;
  const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const weekdayIdx = new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay();
  return { isoDate, jam, hari: HARI[weekdayIdx], weekdayIdx, tahun: p.year, bulan: p.month, tanggal: p.day };
}
const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export function hariIdDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return HARI_ID[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}
export function jamInt(isoJam) { // "07:05" / "07:05:33" -> menit sejak 00:00
  const [h, m] = String(isoJam).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/* ---------- database file ---------- */
let cache = null;

export function defaultSettings() {
  return {
    namaSekolah: 'SMA NEGERI 1 MUNTILAN',
    alamatSekolah: 'Muntilan, Kabupaten Magelang, Jawa Tengah',
    logoUrl: '/assets/logo-smanda.png',
    latitudeSekolah: -7.5707,
    longitudeSekolah: 110.2904,
    radiusAbsensi: 100,
    akurasiGpsMax: 150,
    jamMulaiAbsen: '06:00',
    batasTerlambat: '07:15',
    akhirAbsenMasuk: '23:59',
    jamMulaiPulang: '13:00',
    akhirAbsenPulang: '17:00',
    tahunPelajaran: '2026/2027',
    semester: 'Ganjil',
    // Integrasi Google — bisa diisi lewat ENV (SHEETS_WEBAPP_URL, SHEETS_SECRET,
    // SPREADSHEET_ID, DRIVE_FOLDER_ID) saat first run, atau lewat menu Pengaturan.
    // ENV dibaca HANYA saat database baru dibuat; setelahnya Pengaturan di aplikasi yang berlaku.
    sheetsWebappUrl: process.env.SHEETS_WEBAPP_URL || '',
    driveFolderId: process.env.DRIVE_FOLDER_ID || '1l7_wqttYz2RuVWsPZyl76qXSCP5K2OYm',
    spreadsheetId: process.env.SPREADSHEET_ID || '1cFC-vgywiOYqXIrI9nKKq476c896ZvMZqtuaHn90OEo',
    sheetsSecret: process.env.SHEETS_SECRET || '',
    holidays: [
      { tanggal: '2027-01-01', keterangan: 'Tahun Baru 2027' }
    ],
  };
}

function seedAbsensi(students, settings) {
  // Data contoh 2 minggu terakhir agar grafik & rekap langsung hidup (hanya saat first run).
  // Deterministik (tidak acak setiap boot) dengan PRNG sederhana.
  let s = 987654321;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const rows = [];
  const today = jakartaParts().isoDate;
  const classStatuses = ['HADIR', 'HADIR', 'HADIR', 'HADIR', 'HADIR', 'TERLAMBAT', 'HADIR', 'IZIN', 'HADIR', 'SAKIT', 'HADIR', 'ALPA'];
  for (let back = 14; back >= 1; back--) {
    const d = new Date(Date.now() - back * 86400000);
    const iso = jakartaParts(d).isoDate;
    if (iso === today) continue;
    const wd = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).getUTCDay();
    if (wd === 0) continue; // Minggu libur
    for (const st of students) {
      const r = rnd();
      let status = classStatuses[Math.floor(r * classStatuses.length)];
      if (status === 'ALPA') {
        rows.push({ id: randomId('ABS'), tanggal: iso, hari: hariIdDate(iso), nis: st.nis, namaSiswa: st.namaLengkap, kelas: st.kelas, jamMasuk: null, jamPulang: null, statusKehadiran: 'ALPA', keterangan: 'Tidak ada catatan kehadiran', latMasuk: null, lngMasuk: null, akurasiMasuk: null, jarakMasuk: null, fotoMasuk: null, latPulang: null, lngPulang: null, akurasiPulang: null, jarakPulang: null, fotoPulang: null, statusVerifikasi: '-', dariSeed: true });
        continue;
      }
      const terlambat = status === 'TERLAMBAT';
      const izinSakit = status === 'IZIN' || status === 'SAKIT';
      const mm = terlambat ? 15 + Math.floor(rnd() * 40) : Math.floor(rnd() * 30);
      const hh = terlambat ? 7 : 6;
      const jamMasuk = izinSakit ? null : `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`;
      const jamPulang = izinSakit ? null : `15:${String(Math.floor(rnd() * 30)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`;
      rows.push({
        id: randomId('ABS'), tanggal: iso, hari: hariIdDate(iso), nis: st.nis, namaSiswa: st.namaLengkap, kelas: st.kelas,
        jamMasuk, jamPulang,
        statusKehadiran: status, keterangan: izinSakit ? (status === 'IZIN' ? 'Izin keperluan keluarga (contoh)' : 'Sakit (contoh)') : '',
        latMasuk: izinSakit ? null : +(settings.latitudeSekolah + (rnd() - 0.5) * 0.0006).toFixed(7),
        lngMasuk: izinSakit ? null : +(settings.longitudeSekolah + (rnd() - 0.5) * 0.0006).toFixed(7),
        akurasiMasuk: izinSakit ? null : Math.round(5 + rnd() * 25),
        jarakMasuk: izinSakit ? null : Math.round(rnd() * 60),
        fotoMasuk: null,
        latPulang: izinSakit ? null : +(settings.latitudeSekolah + (rnd() - 0.5) * 0.0006).toFixed(7),
        lngPulang: izinSakit ? null : +(settings.longitudeSekolah + (rnd() - 0.5) * 0.0006).toFixed(7),
        akurasiPulang: izinSakit ? null : Math.round(5 + rnd() * 25),
        jarakPulang: izinSakit ? null : Math.round(rnd() * 60),
        fotoPulang: null,
        statusVerifikasi: izinSakit ? '-' : (rnd() > 0.12 ? 'TERVERIFIKASI' : 'PERLU TINJAUAN'),
        dariSeed: true
      });
    }
  }
  return rows;
}

function seedDb() {
  const settings = defaultSettings();
  const s = (namaLengkap, nis, nisn, kelas, jurusan, noHp) => ({
    idSiswa: randomId('SIS'), nis, nisn, namaLengkap, username: String(nis), passwordHash: hashPassword('siswa123'),
    kelas, jurusan, noHp, fotoReferensi: null, statusAkun: 'AKTIF', dibuatPada: new Date().toISOString()
  });
  const siswa = [
    s('Adinda Putri Ramadhani', '24251001', '0081234501', 'X MIPA 1', 'MIPA', '081234500001'),
    s('Bima Sakti Anggara', '24251002', '0081234502', 'X MIPA 1', 'MIPA', '081234500002'),
    s('Citra Ayu Lestari', '24251003', '0081234503', 'X MIPA 2', 'MIPA', ''),
    s('Dimas Prakoso Wibowo', '24251004', '0081234504', 'X IPS 1', 'IPS', '081234500004'),
    s('Elisa Maharani Sari', '24251005', '0081234505', 'X IPS 1', 'IPS', '081234500005'),
    s('Farhan Naufal Hakim', '23252006', '0071234506', 'XI MIPA 1', 'MIPA', '081234500006'),
    s('Gita Savana Dewi', '23252007', '0071234507', 'XI MIPA 2', 'MIPA', ''),
    s('Hafizh Ramadhan Putra', '23252008', '0071234508', 'XI IPS 1', 'IPS', '081234500008'),
    s('Intan Permata Sari', '23252009', '0071234509', 'XI IPS 2', 'IPS', '081234500009'),
    s('Jibran Al Fatih', '22253010', '0061234510', 'XII MIPA 1', 'MIPA', '081234500010'),
    s('Kirana Laras Maheswari', '22253011', '0061234511', 'XII IPS 1', 'IPS', ''),
    s('Lutfi Hidayat Maulana', '22253012', '0061234512', 'XII IPS 2', 'IPS', '081234500012'),
  ];
  const admin = [
    { idAdmin: randomId('ADM'), username: 'admin', passwordHash: hashPassword('admin123'), namaAdmin: 'Administrator Absensi', levelAkses: 'SUPERADMIN', statusAkun: 'AKTIF' }
  ];
  return {
    settings,
    siswa,
    admin,
    absensi: seedAbsensi(siswa, settings),
    logs: [{ idLog: randomId('LOG'), waktu: new Date().toISOString(), username: 'system', aktivitas: 'INISIALISASI', keterangan: 'Database awal dibuat (mode lokal + siap mirror Google Sheets)', ipAddress: '-', perangkat: '-' }]
  };
}

export function loadDb() {
  if (cache) return cache;
  if (!fs.existsSync(DB_FILE)) {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    cache = seedDb();
    saveDb();
    return cache;
  }
  try {
    cache = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!cache.settings) cache.settings = defaultSettings();
    if (!cache.logs) cache.logs = [];
    if (!cache.holidaysInit) cache.holidaysInit = true;
    return cache;
  } catch (e) {
    const backup = DB_FILE + '.corrupt-' + Date.now();
    fs.copyFileSync(DB_FILE, backup);
    throw new Error('db.json rusak, backup disimpan ke ' + backup);
  }
}
export function saveDb() {
  if (!cache) return;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}
export function resetCache() { cache = null; }

/* ---------- logging aktivitas ---------- */
export function logActivity(username, aktivitas, keterangan = '', req = null) {
  const db = loadDb();
  const ip = req ? (req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '-') : '-';
  const ua = req ? String(req.headers['user-agent'] || '-').slice(0, 180) : '-';
  db.logs.unshift({ idLog: randomId('LOG'), waktu: new Date().toISOString(), username, aktivitas, keterangan, ipAddress: ip, perangkat: ua });
  if (db.logs.length > 2000) db.logs.length = 2000;
  saveDb();
}
