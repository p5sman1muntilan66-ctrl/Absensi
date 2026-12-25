/**
 * lib/sheets.js — Mirror opsional ke Google Spreadsheet lewat Google Apps Script Web App.
 *
 * Cara kerja:
 *  - Admin mengisi "URL Web App Apps Script" + "Secret" di menu Pengaturan.
 *  - Setiap absensi di-POST ke Apps Script (append / update baris ABSENSI).
 *  - Selfie dikirim base64 -> Apps Script simpan ke folder Drive -> URL disimpan di sheet.
 *  - Jika URL kosong / gagal, aplikasi TETAP berfungsi penuh (mode lokal) dan absensi tidak hilang.
 */
import { loadDb } from './db.js';

const TIMEOUT_MS = 12000;

async function callScript(action, payload = {}) {
  const db = loadDb();
  const url = (db.settings.sheetsWebappUrl || '').trim();
  const secret = (db.settings.sheetsSecret || '').trim();
  if (!url) return { ok: false, skipped: true, message: 'URL Apps Script belum diisi' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, action, ...payload }),
      signal: ctrl.signal,
      redirect: 'follow'
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { return { ok: false, message: `Respon Apps Script bukan JSON (HTTP ${res.status}). Pastikan Web App di-deploy dengan akses "Anyone".`, raw: text.slice(0, 300) }; }
    return json;
  } catch (e) {
    return { ok: false, message: e.name === 'AbortError' ? 'Timeout memanggil Google (>12 dtk)' : `Gagal terhubung ke Google: ${e.message}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function testConnection() {
  return callScript('ping', {});
}

export async function uploadSelfieToDrive(base64Jpeg, filename) {
  if (!base64Jpeg) return { ok: false, skipped: true };
  return callScript('uploadPhoto', { base64: base64Jpeg, filename });
}

export async function pushAbsenMasuk(rec) {
  return callScript('absenMasuk', {
    id: rec.id, tanggal: rec.tanggal, hari: rec.hari, nis: rec.nis,
    namaSiswa: rec.namaSiswa, kelas: rec.kelas, jamMasuk: rec.jamMasuk,
    statusKehadiran: rec.statusKehadiran, keterangan: rec.keterangan || '',
    lat: rec.latMasuk, lng: rec.lngMasuk, akurasi: rec.akurasiMasuk, jarak: rec.jarakMasuk,
    foto: rec.fotoMasukUrl || rec.fotoMasuk || '', statusVerifikasi: rec.statusVerifikasi || 'TERVERIFIKASI'
  });
}

export async function pushAbsenPulang(rec) {
  return callScript('absenPulang', {
    tanggal: rec.tanggal, nis: rec.nis, jamPulang: rec.jamPulang,
    lat: rec.latPulang, lng: rec.lngPulang, akurasi: rec.akurasiPulang, jarak: rec.jarakPulang,
    foto: rec.fotoPulangUrl || rec.fotoPulang || ''
  });
}

export async function syncStudentsFromSheet() {
  return callScript('exportSiswa', {});
}

export async function initSheets() {
  return callScript('setup', {});
}
