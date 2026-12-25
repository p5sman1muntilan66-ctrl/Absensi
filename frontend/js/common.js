/* common.js — API client, auth guard, toast, helpers (dipakai semua halaman) */
'use strict';

const API_BASE = (typeof window !== 'undefined' && window.SIABSENSI_API) ? String(window.SIABSENSI_API).replace(/\/+$/, '') : '';
/* Mode jembatan 100% Google: SIABSENSI_API berisi URL Google Apps Script Web App (/exec).
   Semua request dikirim sebagai POST text/plain (tanpa preflight CORS) dengan HTTP handler
   route di sisi Google. GET dipakai lewat ?path=... untuk fetch sederhana. */
const BRIDGE_MODE = /script\.google(usercontent)?\.com/.test(API_BASE);
function apiUrl(path) {
  if (BRIDGE_MODE) return API_BASE + (API_BASE.includes('?') ? '&' : '?') + 'path=' + encodeURIComponent(String(path));
  return API_BASE + path;
}

/* ---------- Storage aman: beberapa environment (iframe sandbox, mode privat) ----------
   memblokir localStorage. Sediakan fallback memori + serah-terima sesi lewat URL hash. */
const storageAvailable = (() => {
  try {
    const k = '__sia_test__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
})();
const safeStorage = {
  get(k) { try { return window.localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { window.localStorage.setItem(k, v); return true; } catch { return false; } },
  remove(k) { try { window.localStorage.removeItem(k); } catch { /* abaikan */ } }
};
let memSession = null; // { token, user } dipakai bila storage diblokir

/* Serah-terima sesi lewat #hash untuk environment yang memblokir storage.
   Hash tidak dikirim ke server. Dibersihkan dari URL setelah dibaca. */
function adoptHashSession() {
  try {
    const m = /[#&]t=([A-Za-z0-9._-]+)(?:&u=([^&]+))?/.exec(location.hash || '');
    if (!m) return false;
    const token = m[1];
    let user = null;
    if (m[2]) { try { user = JSON.parse(decodeURIComponent(escape(atob(m[2])))); } catch { user = null; } }
    memSession = { token, user };
    // bersihkan URL
    if (history && history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    return true;
  } catch { return false; }
}
adoptHashSession();

function buildSessionHash(token, user) {
  return '#t=' + encodeURIComponent(token) + '&u=' + btoa(unescape(encodeURIComponent(JSON.stringify(user))));
}

const API = {
  storageOk: () => storageAvailable,
  token: () => {
    if (storageAvailable) return safeStorage.get('sia_token') || '';
    return (memSession && memSession.token) || '';
  },
  user: () => {
    if (storageAvailable) { try { const v = safeStorage.get('sia_user'); return v ? JSON.parse(v) : null; } catch { return null; } }
    return (memSession && memSession.user) || null;
  },
  setSession(token, user) {
    if (storageAvailable) { safeStorage.set('sia_token', token); safeStorage.set('sia_user', JSON.stringify(user)); }
    memSession = { token, user };
  },
  clearSession() { safeStorage.remove('sia_token'); safeStorage.remove('sia_user'); memSession = null; },
  /* Redirect pasca-login: pakai navigasi normal bila storage OK,
     bila tidak, titipkan sesi di URL hash (stateless, tanpa server). */
  redirectAfterLogin(url, token, user) {
    if (storageAvailable || !token) { window.location.href = url; return; }
    window.location.href = url + buildSessionHash(token, user);
  },
  async call(path, { method = 'GET', body, headers = {} } = {}) {
    const opt = { method, headers: { ...headers } };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const t = API.token();
    let res;
    if (BRIDGE_MODE) {
      try {
        if (method === 'GET') {
          res = await fetch(apiUrl(path) + '&token=' + encodeURIComponent(t || ''), { method: 'GET' });
        } else {
          res = await fetch(API_BASE, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ method, path, body, token: t || '', ua: (typeof navigator !== 'undefined' ? navigator.userAgent : 'web') })
          });
        }
      } catch (e) { return { ok: false, status: 0, message: 'Koneksi internet bermasalah atau server tidak terjangkau.' }; }
    } else {
      if (t) opt.headers['Authorization'] = 'Bearer ' + t;
      try { res = await fetch(apiUrl(path), opt); }
      catch (e) { return { ok: false, status: 0, message: 'Koneksi internet bermasalah atau server tidak terjangkau.' }; }
    }
    let data = null;
    try { data = await res.json(); } catch { data = { ok: false, message: 'Respon server tidak valid.' }; }
    // Mode jembatan: HTTP selalu 200 — kode semantik ada di field "status" body
    const status = (BRIDGE_MODE && data && data.status) ? data.status : res.status;
    if (status === 401 && !path.startsWith('/api/auth/login')) {
      API.clearSession();
      showToast('Sesi berakhir. Silakan login kembali.', 'error');
      setTimeout(() => { window.location.href = '/'; }, 1200);
      throw new Error('unauthorized');
    }
    return { status, ...(data || {}) };
  },
  async logout() { try { await API.call('/api/auth/logout', { method: 'POST' }); } catch (_) {} API.clearSession(); window.location.href = '/'; }
};

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* URL media selfie: tambahkan token untuk file lokal (butuh auth) */
function mediaUrl(u) {
  if (!u) return null;
  if (/^https?:\/\//i.test(u) || u.startsWith('data:')) return u;
  return apiUrl(u) + (u.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(API.token());
}

/* Toast notifikasi */
function showToast(message, type = 'success') {
  let host = document.getElementById('toast');
  if (!host) { host = document.createElement('div'); host.id = 'toast'; document.body.appendChild(host); }
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'error' ? 'error' : type === 'info' ? '' : 'success');
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(-6px)'; setTimeout(() => el.remove(), 350); }, 4600);
}

/* Jam digital real-time (Asia/Jakarta via server-synced offset) */
let serverOffsetMs = 0;
async function syncServerClock() {
  try {
    const r = await fetch(apiUrl('/api/server-time'));
    const d = await r.json();
    if (d.ok) serverOffsetMs = new Date(d.iso).getTime() - Date.now();
  } catch (_) { /* pakai jam perangkat */ }
}
function wireClock(elTime, elDate) {
  const tick = () => {
    const now = new Date(Date.now() + serverOffsetMs);
    if (elTime) elTime.innerHTML = now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(/:([0-9]{2})$/, '<span class="sec">$1</span>');
    if (elDate) elDate.textContent = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
  };
  syncServerClock().then(tick); tick(); setInterval(tick, 1000);
}

/* Format tanggal & status */
function fmtTanggalID(iso) {
  if (!iso) return '-';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, d)));
}
function badgeStatus(status) {
  const s = String(status || 'BELUM ABSEN');
  const cls = { 'HADIR': 'b-hadir', 'TERLAMBAT': 'b-terlambat', 'IZIN': 'b-izin', 'SAKIT': 'b-sakit', 'ALPA': 'b-alpa', 'DINAS SEKOLAH': 'b-dinas' }[s] || 'b-belum';
  return `<span class="badge ${cls}">${escapeHtml(s)}</span>`;
}
function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();
}

/* PWA service worker */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

/* Guard halaman berdasarkan peran */
function requireRole(role) {
  const u = API.user();
  if (!u || u.role !== role) { window.location.href = 'index.html'; return null; }
  return u;
}
