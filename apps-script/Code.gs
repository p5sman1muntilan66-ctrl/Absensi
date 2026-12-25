/**
 * ============================================================
 *  SIABSENSI SMA NEGERI 1 MUNTILAN — Google Apps Script Web App
 *  Jembatan antara aplikasi web dengan Google Spreadsheet + Drive
 * ============================================================
 *  CARA PAKAI (ringkas — detail lengkap ada di PANDUAN.md):
 *   1. Buka Spreadsheet sekolah → menu Extensions / Ekstensi → Apps Script
 *   2. Hapus isi default, tempel SELURUH kode ini
 *   3. Isi SECRET di bawah dengan string rahasia bebas (mis. "smanda-secret-2026")
 *   4. Deploy → New deployment → Web app
 *        • Execute as: Me (akun sekolah)
 *        • Who has access: Anyone
 *   5. Salin URL yang berakhiran /exec → tempel di menu Pengaturan aplikasi
 *   6. Klik "Inisialisasi Sheet" di Pengaturan untuk membuat 5 sheet + header
 * ============================================================
 */

const SHEET_ID  = '1cFC-vgywiOYqXIrI9nKKq476c896ZvMZqtuaHn90OEo';   // ID spreadsheet sekolah
const FOLDER_ID = '1l7_wqttYz2RuVWsPZyl76qXSCP5K2OYm';              // ID folder Drive untuk selfie
const SECRET    = 'GANTI-DENGAN-SECRET-RAHASIA-ANDA';                // <== WAJIB diganti, samakan dengan "Secret Key" di Pengaturan aplikasi

const HEADERS = {
  DATA_SISWA:    ['ID_SISWA','NIS','NISN','NAMA_LENGKAP','USERNAME','PASSWORD_HASH','KELAS','JURUSAN_KELAS','NOMOR_HP','FOTO_REFERENSI','STATUS_AKUN'],
  ABSENSI:       ['ID_ABSENSI','TANGGAL','HARI','NIS','NAMA_SISWA','KELAS','JAM_MASUK','JAM_PULANG','STATUS_KEHADIRAN','KETERANGAN','LATITUDE_MASUK','LONGITUDE_MASUK','AKURASI_GPS_MASUK','JARAK_DARI_SEKOLAH_MASUK','FOTO_SELFIE_MASUK','LATITUDE_PULANG','LONGITUDE_PULANG','AKURASI_GPS_PULANG','JARAK_DARI_SEKOLAH_PULANG','FOTO_SELFIE_PULANG','STATUS_VERIFIKASI'],
  PENGATURAN:    ['NAMA_SEKOLAH','LATITUDE_SEKOLAH','LONGITUDE_SEKOLAH','RADIUS_ABSENSI','JAM_MASUK','BATAS_TERLAMBAT','JAM_PULANG','TAHUN_PELAJARAN','SEMESTER'],
  ADMIN:         ['ID_ADMIN','USERNAME','PASSWORD_HASH','NAMA_ADMIN','LEVEL_AKSES','STATUS_AKUN'],
  LOG_AKTIVITAS: ['ID_LOG','WAKTU','USERNAME','AKTIVITAS','KETERANGAN','IP_ADDRESS','PERANGKAT']
};

/* ---------- util ---------- */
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
  ensureSheet('DATA_SISWA', HEADERS.DATA_SISWA);
  ensureSheet('ABSENSI', HEADERS.ABSENSI);
  ensureSheet('PENGATURAN', HEADERS.PENGATURAN,
    ['SMA NEGERI 1 MUNTILAN', -7.5707, 110.2904, 100, '07:15', '07:15', '15:00', '2026/2027', 'Ganjil']);
  ensureSheet('ADMIN', HEADERS.ADMIN);
  ensureSheet('LOG_AKTIVITAS', HEADERS.LOG_AKTIVITAS);
  // Rapikan: hapus sheet default "Sheet1" bila kosong
  const def = ss().getSheetByName('Sheet1') || ss().getSheetByName('Sheet');
  if (def && def.getLastRow() === 0 && ss().getSheets().length > 5) ss().deleteSheet(def);
}
function rowsAsObjects(sh) {
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(h => String(h).trim().toLowerCase().replace(/\s+/g, '_'));
  return values.slice(1).filter(r => r.some(c => String(c) !== '')).map(r => {
    const o = {};
    headers.forEach((h, i) => { o[h] = r[i]; });
    return o;
  });
}
function appendLog(username, aktivitas, keterangan) {
  const sh = ensureSheet('LOG_AKTIVITAS', HEADERS.LOG_AKTIVITAS);
  sh.appendRow(['LOG-' + new Date().getTime(), Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss'), username, aktivitas, keterangan || '', '', 'AppsScript']);
}

/* ---------- HTTP handlers ---------- */
function doGet(e) {
  return jsonOut({ ok: true, message: 'SIABSENSI Apps Script aktif. Gunakan POST dari aplikasi.', waktu: new Date().toISOString() });
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!SECRET || SECRET === 'GANTI-DENGAN-SECRET-RAHASIA-ANDA') {
      return jsonOut({ ok: false, message: 'SECRET di Apps Script belum diisi / masih default. Edit kode lalu redeploy.' });
    }
    if (String(body.secret || '') !== SECRET) {
      return jsonOut({ ok: false, message: 'Secret key salah. Periksa menu Pengaturan aplikasi.' });
    }
    const action = String(body.action || '');

    /* --- uji koneksi --- */
    if (action === 'ping') {
      const spreadsheetName = ss().getName();
      let folderName = '(folder tidak ditemukan)';
      try { folderName = DriveApp.getFolderById(FOLDER_ID).getName(); } catch (err) { folderName = 'TIDAK ADA AKSES: ' + err; }
      return jsonOut({ ok: true, message: 'Koneksi Google berhasil.', spreadsheet: spreadsheetName, folder: folderName });
    }

    /* --- buat struktur sheet --- */
    if (action === 'setup') {
      sheetSetup();
      return jsonOut({ ok: true, message: '5 sheet (DATA_SISWA, ABSENSI, PENGATURAN, ADMIN, LOG_AKTIVITAS) dibuat/diverifikasi.' });
    }

    /* --- ekspor data siswa ke aplikasi (untuk sinkron) --- */
    if (action === 'exportSiswa') {
      const sh = ensureSheet('DATA_SISWA', HEADERS.DATA_SISWA);
      const rows = rowsAsObjects(sh).map(r => ({
        idSiswa: r.id_siswa, nis: r.nis, nisn: r.nisn,
        namaLengkap: r.nama_lengkap,
        username: r.username,
        passwordHash: r.password_hash,
        kelas: r.kelas,
        jurusan: r.jurusan_kelas || r.jurusan || '',
        noHp: r.nomor_hp || r.no_hp || '',
        fotoReferensi: r.foto_referensi || '',
        statusAkun: r.status_akun || 'AKTIF'
      }));
      return jsonOut({ ok: true, rows });
    }

    /* --- selfie → Google Drive --- */
    if (action === 'uploadPhoto') {
      const bytes = Utilities.base64Decode(body.base64 || '');
      const filename = String(body.filename || ('selfie-' + new Date().getTime() + '.jpg')).replace(/[^A-Za-z0-9._-]/g, '_');
      const blob = Utilities.newBlob(bytes, 'image/jpeg', filename);
      const folder = DriveApp.getFolderById(FOLDER_ID);
      const file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      const url = 'https://drive.google.com/uc?export=view&id=' + file.getId();
      return jsonOut({ ok: true, url: url, fileId: file.getId() });
    }

    /* --- absen masuk → baris baru di ABSENSI --- */
    if (action === 'absenMasuk') {
      const sh = ensureSheet('ABSENSI', HEADERS.ABSENSI);
      // cegah duplikat (NIS + TANGGAL)
      const last = sh.getLastRow();
      if (last > 1) {
        const data = sh.getRange(2, 1, last - 1, HEADERS.ABSENSI.length).getValues();
        for (let i = 0; i < data.length; i++) {
          const tgl = data[i][1];
          const nis = String(data[i][3]);
          const tglIso = (tgl instanceof Date) ? Utilities.formatDate(tgl, 'Asia/Jakarta', 'yyyy-MM-dd') : String(tgl).slice(0, 10);
          if (tglIso === String(body.tanggal) && nis === String(body.nis)) {
            if (data[i][6]) { // JAM_MASUK sudah terisi
              return jsonOut({ ok: false, message: 'Absen masuk untuk tanggal ini sudah tercatat di Google Sheets (baris ' + (i + 2) + ').' });
            }
            break;
          }
        }
      }
      sh.appendRow([
        body.id || ('ABS-' + new Date().getTime()),
        body.tanggal, body.hari, body.nis, body.namaSiswa, body.kelas,
        body.jamMasuk, '', body.statusKehadiran, body.keterangan || '',
        body.lat, body.lng, body.akurasi, body.jarak, body.foto || '',
        '', '', '', '', '', body.statusVerifikasi || 'TERVERIFIKASI'
      ]);
      appendLog(body.nis, 'ABSEN_MASUK', (body.statusKehadiran || '') + ' jarak ' + body.jarak + 'm');
      return jsonOut({ ok: true, message: 'Absen masuk tercatat di Google Sheets.' });
    }

    /* --- absen pulang → update baris yang sama --- */
    if (action === 'absenPulang') {
      const sh = ensureSheet('ABSENSI', HEADERS.ABSENSI);
      const last = sh.getLastRow();
      if (last < 2) return jsonOut({ ok: false, message: 'Belum ada baris ABSENSI hari ini di Google Sheets.' });
      const width = HEADERS.ABSENSI.length;
      const data = sh.getRange(2, 1, last - 1, width).getValues();
      for (let i = 0; i < data.length; i++) {
        const tgl = data[i][1];
        const nis = String(data[i][3]);
        const tglIso = (tgl instanceof Date) ? Utilities.formatDate(tgl, 'Asia/Jakarta', 'yyyy-MM-dd') : String(tgl).slice(0, 10);
        if (tglIso === String(body.tanggal) && nis === String(body.nis)) {
          const rowIndex = i + 2;
          sh.getRange(rowIndex, 8).setValue(body.jamPulang);   // JAM_PULANG
          sh.getRange(rowIndex, 16, 1, 6).setValues([[body.lat, body.lng, body.akurasi, body.jarak, body.foto || '', data[i][20] || 'TERVERIFIKASI']]); // LAT..FOTO_PULANG (STATUS_VERIFIKASI dipertahankan)
          appendLog(body.nis, 'ABSEN_PULANG', 'jarak ' + body.jarak + 'm');
          return jsonOut({ ok: true, message: 'Absen pulang tercatat di Google Sheets.' });
        }
      }
      // Tidak ketemu baris masuk → buat baris baru agar data tidak hilang
      sh.appendRow(['ABS-' + new Date().getTime(), body.tanggal, '', body.nis, '', '',
        '', body.jamPulang, 'PULANG SAJA', 'Absen masuk tidak tercatat via aplikasi',
        '', '', '', '', '',
        body.lat, body.lng, body.akurasi, body.jarak, body.foto || '', 'PERLU TINJAUAN']);
      return jsonOut({ ok: true, message: 'Absen pulang dicatat sebagai baris baru (absen masuk tidak ditemukan di sheet).' });
    }

    return jsonOut({ ok: false, message: 'Action tidak dikenal: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, message: 'Error Apps Script: ' + err });
  }
}
