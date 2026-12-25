/**
 * config.js — Konfigurasi FRONTEND (aman untuk GitHub; bukan tempat rahasia).
 *
 * Rekomendasi (100% Google, tanpa server/kartu/npm):
 *   isi dengan URL Web App Google Apps Script Anda (berakhiran /exec), contoh:
 *   window.SIABSENSI_API = 'https://script.google.com/macros/s/AKfy.../exec';
 *   -> Frontend memanggil Google Sheets langsung lewat jembatan (mode BRIDGE).
 *
 * Alternatif (backend Node/Express, mis. di Render):
 *   isi dengan URL backend, contoh: window.SIABSENSI_API = 'https://nama.onrender.com';
 *
 * Kosong ('') -> panggil API di origin yang sama (hanya untuk monorepo lokal).
 */
window.SIABSENSI_API = 'https://script.google.com/macros/s/AKfycbx5q9ehEIM9P16YCIWk-n9Dbe1lSg2ldLB9LJYpK15JjlkLJMVpdz86xWVmgDaHgxQ/exec';
