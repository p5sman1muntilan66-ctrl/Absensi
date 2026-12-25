/* admin.js — Panel administrator: dashboard, monitoring, siswa, laporan, pengaturan */
'use strict';

const user = requireRole('admin');
if (!user) throw new Error('redirect');

wireClock(document.getElementById('tbClock'), document.getElementById('tbDate'));
document.getElementById('btnLogout').addEventListener('click', () => API.logout());
document.getElementById('tbAvatar').textContent = initials(user.nama);

const todayJakarta = () => { const d = new Date(Date.now() + (7 * 3600e3 + new Date().getTimezoneOffset() * 60000)); return d.toISOString().slice(0, 10); };

fetch(apiUrl('/api/public/sekolah')).then(r => r.json()).then(d => { if (d.ok) { document.getElementById('tbLogo').src = d.logoUrl; document.getElementById('printLogo').src = d.logoUrl; document.getElementById('logoPreview').src = d.logoUrl; } }).catch(() => {});

/* ============ Navigasi sidebar ============ */
const sideLinks = document.querySelectorAll('.side-link');
function goView(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === id));
  sideLinks.forEach(b => b.classList.toggle('active', b.dataset.view === id));
  if (id === 'viewMonitoring') loadMonitoring();
  if (id === 'viewSiswa') loadSiswa();
  if (id === 'viewLaporan') { /* menunggu klik Tampilkan */ }
  if (id === 'viewPengaturan') loadSettings();
  if (id === 'viewAdmins') loadAdmins();
  if (id === 'viewLogs') loadLogs();
  window.scrollTo({ top: 0 });
}
sideLinks.forEach(b => b.addEventListener('click', () => goView(b.dataset.view)));

/* =================================================================
 * DASHBOARD — statistik & grafik
 * =============================================================== */
async function loadDashboard() {
  const r = await API.call('/api/admin/stats');
  if (!r.ok) return;
  document.getElementById('dashTanggal').textContent = fmtTanggalID(r.tanggal);
  document.getElementById('sheetsBadge').style.display = r.sheetsTerhubung ? 'inline-flex' : 'none';
  document.getElementById('sheetsBadgeOff').style.display = r.sheetsTerhubung ? 'none' : 'inline-flex';

  const kpis = [
    ['Total Siswa', r.totalSiswa, 'accent', 'Siswa akun aktif'],
    ['Hadir', r.hadir, '', 'Tepat waktu'],
    ['Terlambat', r.terlambat, '', '> batas jam masuk'],
    ['Izin', r.izin, '', 'Dengan keterangan'],
    ['Sakit', r.sakit, '', 'Dengan keterangan'],
    ['Alpa', r.alpa, '', 'Tanpa keterangan'],
    ['Belum Absen', r.belum, '', 'Hingga saat ini'],
    ['Sudah Pulang', r.sudahPulang, '', 'Absen pulang tercatat']
  ];
  document.getElementById('kpiGrid').innerHTML = kpis.map(([label, value, kind, foot]) => `
    <div class="card kpi ${kind === 'accent' ? 'accent' : ''}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-foot">${foot}</span></div>
  `).join('');

  renderTrendChart(r.trend);
  renderKelasChart(r.perKelas, r.totalSiswa);
  renderDonut(r.persenKehadiran);
}

function renderTrendChart(trend) {
  const W = 640, H = 210, padL = 30, padB = 26, padT = 12;
  const maxV = Math.max(4, ...trend.map(t => Math.max(t.hadir + t.terlambat, t.izin + t.sakit, t.alpa)));
  const n = trend.length, slot = (W - padL - 8) / n, bw = Math.max(4, slot * 0.62);
  const y = v => padT + (H - padB - padT) * (1 - v / maxV);
  let bars = '', labels = '';
  trend.forEach((t, i) => {
    const x = padL + i * slot + (slot - bw) / 2;
    const segs = [
      { v: t.hadir, c: '#0ea5e9' }, { v: t.terlambat, c: '#f59e0b' },
      { v: t.izin + t.sakit, c: '#a855f7' }, { v: t.alpa, c: '#ef4444' }
    ];
    let acc = 0;
    for (const s of segs) {
      if (!s.v) continue;
      const y0 = y(acc), y1 = y(acc + s.v);
      bars += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${(y0 - y1).toFixed(1)}" fill="${s.c}" rx="1.5"><title>${t.tanggal}: ${s.v}</title></rect>`;
      acc += s.v;
    }
    if (i % 3 === 0) labels += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" font-size="10" fill="#64748b" text-anchor="middle">${t.label}</text>`;
  });
  const gridlines = [0.25, 0.5, 0.75, 1].map(f => {
    const gy = y(maxV * f);
    return `<line x1="${padL}" y1="${gy}" x2="${W}" y2="${gy}" stroke="#e2e8f0" stroke-dasharray="3 4"/><text x="${padL - 5}" y="${gy + 3}" font-size="9" fill="#94a3b8" text-anchor="end">${Math.round(maxV * f)}</text>`;
  }).join('');
  document.getElementById('trendChart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;" role="img">${gridlines}${bars}${labels}</svg>`;
}

function renderKelasChart(perKelas, totalSiswa) {
  if (!perKelas.length) { document.getElementById('kelasChart').innerHTML = '<p class="muted">Belum ada data kelas.</p>'; return; }
  const maxTotal = Math.max(...perKelas.map(k => k.total), 1);
  document.getElementById('kelasChart').innerHTML = perKelas.map(k => {
    const hadir = k.hadir + k.terlambat + (k.dinas || 0);
    const pct = k.total ? Math.round((hadir / k.total) * 100) : 0;
    const w = Math.round((k.total / maxTotal) * 100);
    const bar = Math.round((hadir / k.total) * w) || 0;
    return `<div style="margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;"><b style="color:var(--navy-800)">${escapeHtml(k.kelas)}</b><span class="muted">${hadir}/${k.total} • ${pct}%</span></div>
      <div class="progress" style="height:10px;"><div style="width:${w}%;background:#e2e8f0;position:relative;"><div style="position:absolute;left:0;top:0;bottom:0;width:${pct}%;background:linear-gradient(90deg,#38bdf8,#0ea5e9);border-radius:99px;"></div></div></div>
    </div>`;
  }).join('');
}

function renderDonut(pct) {
  const r = 52, c = 2 * Math.PI * r, off = c * (1 - pct / 100);
  document.getElementById('donutChart').innerHTML = `
    <svg width="130" height="130" viewBox="0 0 130 130">
      <circle cx="65" cy="65" r="${r}" stroke="#e2e8f0" stroke-width="16" fill="none"/>
      <circle cx="65" cy="65" r="${r}" stroke="#0ea5e9" stroke-width="16" fill="none" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 65 65)"/>
      <text x="65" y="71" text-anchor="middle" font-size="22" font-weight="800" fill="#10254a">${pct}%</text>
    </svg>`;
  document.getElementById('persenBesar').textContent = pct + '%';
}
document.getElementById('btnRefreshDash').addEventListener('click', loadDashboard);

/* =================================================================
 * MONITORING REAL-TIME
 * =============================================================== */
const monTanggal = document.getElementById('monTanggal');
monTanggal.value = todayJakarta();
let monTimer = null;

function media(u) { return u ? mediaUrl(u) : null; }

async function loadMonitoring() {
  const params = new URLSearchParams({ tanggal: monTanggal.value, kelas: document.getElementById('monKelas').value, status: document.getElementById('monStatus').value, q: document.getElementById('monQuery').value.trim() });
  const r = await API.call('/api/admin/absensi?' + params);
  if (!r.ok) return;
  document.getElementById('monCount').textContent = r.rows.length;
  const tbody = document.getElementById('monBody');
  if (!r.rows.length) { tbody.innerHTML = '<tr><td colspan="10" class="muted">Belum ada catatan absensi untuk filter ini.</td></tr>'; return; }
  tbody.innerHTML = r.rows.map((a, i) => {
    const foto = media(a.fotoMasukTampil || a.fotoPulangTampil);
    const mapLink = (a.latMasuk != null) ? `https://www.openstreetmap.org/?mlat=${a.latMasuk}&mlon=${a.lngMasuk}#map=18/${a.latMasuk}/${a.lngMasuk}` : null;
    return `<tr>
      <td>${i + 1}</td>
      <td>${foto ? `<img class="thumb" src="${foto}" alt="Selfie ${escapeHtml(a.namaSiswa)}" data-foto="${foto}" data-nama="${escapeHtml(a.namaSiswa)}" />` : '<span class="muted">—</span>'}</td>
      <td><b>${escapeHtml(a.namaSiswa)}</b><br /><span class="muted">NIS ${escapeHtml(a.nis)}</span></td>
      <td>${escapeHtml(a.kelas)}</td>
      <td>${a.jamMasuk ? escapeHtml(a.jamMasuk.slice(0, 5)) : '—'}</td>
      <td>${a.jamPulang ? escapeHtml(a.jamPulang.slice(0, 5)) : '—'}</td>
      <td>${mapLink ? `<a class="link-inline" href="${mapLink}" target="_blank" rel="noopener">Peta ↗</a>` : '—'}${a.latMasuk != null ? `<br /><span class="muted" style="font-size:10.5px;">${Number(a.latMasuk).toFixed(5)}, ${Number(a.lngMasuk).toFixed(5)}</span>` : ''}</td>
      <td>${a.jarakMasuk != null ? `${a.jarakMasuk} m<br /><span class="muted">±${a.akurasiMasuk} m</span>` : '—'}</td>
      <td>${badgeStatus(a.statusKehadiran)}</td>
      <td><select class="input" style="padding:6px 8px;font-size:11px;min-width:130px;" data-id="${escapeHtml(a.id)}" data-current="${escapeHtml(a.statusKehadiran)}">
        ${['HADIR', 'TERLAMBAT', 'IZIN', 'SAKIT', 'ALPA', 'DINAS SEKOLAH'].map(s => `<option ${s === a.statusKehadiran ? 'selected' : ''}>${s}</option>`).join('')}
      </select></td>
    </tr>`;
  }).join('');
}

document.getElementById('monBody').addEventListener('click', e => {
  const img = e.target.closest('img[data-foto]');
  if (!img) return;
  document.getElementById('monDetailTitle').textContent = 'Selfie — ' + img.dataset.nama;
  document.getElementById('monDetailBody').innerHTML = `<img src="${img.dataset.foto}" alt="Selfie ${escapeHtml(img.dataset.nama)}" style="width:100%;border-radius:14px;" /><p class="muted" style="margin-top:8px;">Foto selfie absensi — hanya untuk pihak sekolah yang berwenang.</p>`;
  document.getElementById('monDetailModal').classList.add('open');
});
document.getElementById('monBody').addEventListener('change', async e => {
  const sel = e.target.closest('select[data-id]');
  if (!sel) return;
  const keterangan = prompt('Keterangan (opsional, mis. surat dokter / izin orang tua):', '') ?? undefined;
  const r = await API.call(`/api/admin/absensi/${encodeURIComponent(sel.dataset.id)}`, { method: 'PUT', body: { statusKehadiran: sel.value, ...(keterangan !== undefined ? { keterangan } : {}) } });
  if (r.ok) { showToast('Status diperbarui: ' + sel.value, 'success'); loadMonitoring(); }
  else { showToast(r.message || 'Gagal memperbarui.', 'error'); sel.value = sel.dataset.current; }
});
['monTanggal', 'monKelas', 'monStatus'].forEach(id => document.getElementById(id).addEventListener('change', loadMonitoring));
document.getElementById('monQuery').addEventListener('input', debounce(loadMonitoring, 350));
document.getElementById('btnCloseMonDetail').addEventListener('click', () => document.getElementById('monDetailModal').classList.remove('open'));

// Auto-refresh 15 detik saat view monitoring aktif
setInterval(() => { if (document.getElementById('viewMonitoring').classList.contains('active')) loadMonitoring(); }, 15000);

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* =================================================================
 * DATA SISWA — CRUD, impor/ekspor CSV, reset password
 * =============================================================== */
const siswaBody = document.getElementById('siswaBody');

async function loadSiswa() {
  const q = document.getElementById('siswaQuery').value.trim();
  const kelas = document.getElementById('siswaKelas').value;
  const r = await API.call('/api/admin/siswa?q=' + encodeURIComponent(q) + '&kelas=' + encodeURIComponent(kelas));
  if (!r.ok) return;
  document.getElementById('siswaCount').textContent = `${r.total} siswa ditampilkan`;
  const kelasSel = document.getElementById('siswaKelas');
  if (kelasSel.options.length <= 1) for (const k of r.kelasList) kelasSel.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`);
  const fillKelas = sel => { if (sel.options.length <= 1) for (const k of r.kelasList) sel.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`); };
  fillKelas(document.getElementById('monKelas')); fillKelas(document.getElementById('repKelas'));
  if (!r.rows.length) { siswaBody.innerHTML = '<tr><td colspan="7" class="muted">Tidak ada siswa cocok.</td></tr>'; return; }
  siswaBody.innerHTML = r.rows.map(s => `<tr>
    <td><b>${escapeHtml(s.nis)}</b></td>
    <td>${escapeHtml(s.namaLengkap)}</td>
    <td>${escapeHtml(s.kelas)}</td>
    <td>${escapeHtml(s.nisn || '-')}</td>
    <td>${escapeHtml(s.noHp || '-')}</td>
    <td>${s.statusAkun === 'AKTIF' ? '<span class="badge b-ok">Aktif</span>' : '<span class="badge b-alpa">Nonaktif</span>'}</td>
    <td style="white-space:nowrap;">
      <button class="btn btn-ghost btn-sm" data-act="edit" data-id="${escapeHtml(s.idSiswa)}">Edit</button>
      <button class="btn btn-ghost btn-sm" data-act="reset" data-id="${escapeHtml(s.idSiswa)}" data-nama="${escapeHtml(s.namaLengkap)}">Reset PW</button>
      <button class="btn btn-ghost btn-sm" data-act="toggle" data-id="${escapeHtml(s.idSiswa)}" data-status="${s.statusAkun}">${s.statusAkun === 'AKTIF' ? 'Nonaktifkan' : 'Aktifkan'}</button>
    </td>
  </tr>`).join('');
}

document.getElementById('siswaQuery').addEventListener('input', debounce(loadSiswa, 300));
document.getElementById('siswaKelas').addEventListener('change', loadSiswa);

// Modal tambah/edit
const siswaModal = document.getElementById('siswaModal');
const siswaForm = document.getElementById('siswaForm');
function openSiswaModal(row) {
  document.getElementById('siswaModalTitle').textContent = row ? 'Edit Siswa' : 'Tambah Siswa';
  document.getElementById('fIdSiswa').value = row ? row.idSiswa : '';
  document.getElementById('fNis').value = row ? row.nis : '';
  document.getElementById('fNisn').value = row ? (row.nisn || '') : '';
  document.getElementById('fNama').value = row ? row.namaLengkap : '';
  document.getElementById('fKelas').value = row ? row.kelas : '';
  document.getElementById('fJurusan').value = row ? (row.jurusan || '') : '';
  document.getElementById('fHp').value = row ? (row.noHp || '') : '';
  document.getElementById('fUsername').value = row ? row.username : '';
  document.getElementById('fPassword').value = '';
  document.getElementById('fStatus').value = row ? row.statusAkun : 'AKTIF';
  siswaModal.classList.add('open');
}
function closeSiswaModal() { siswaModal.classList.remove('open'); }
document.getElementById('btnAddSiswa').addEventListener('click', () => openSiswaModal(null));
document.getElementById('btnCloseSiswaModal').addEventListener('click', closeSiswaModal);
document.getElementById('btnCancelSiswa').addEventListener('click', closeSiswaModal);

siswaBody.addEventListener('click', async e => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  if (btn.dataset.act === 'edit') {
    const r = await API.call('/api/admin/siswa?q=');
    const row = (r.rows || []).find(s => s.idSiswa === id);
    if (row) openSiswaModal(row);
  } else if (btn.dataset.act === 'reset') {
    if (!confirm(`Reset password ${btn.dataset.nama}?`)) return;
    const r = await API.call(`/api/admin/siswa/${encodeURIComponent(id)}/reset-password`, { method: 'POST' });
    if (r.ok) showPasswordNotice(`Password baru untuk ${btn.dataset.nama}: <b style="font-size:17px;letter-spacing:.03em;">${escapeHtml(r.passwordBaru)}</b><br /><span class="muted">Catat &amp; berikan ke siswa. Password tidak ditampilkan lagi.</span>`);
    else showToast(r.message || 'Gagal reset.', 'error');
  } else if (btn.dataset.act === 'toggle') {
    const nonaktifkan = btn.dataset.status === 'AKTIF';
    if (!confirm(nonaktifkan ? 'Nonaktifkan akun siswa ini?' : 'Aktifkan kembali akun ini?')) return;
    if (nonaktifkan) {
      const r = await API.call(`/api/admin/siswa/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast(r.message || (r.ok ? 'Dinonaktifkan.' : 'Gagal.'), r.ok ? 'success' : 'error');
    } else {
      const r = await API.call(`/api/admin/siswa/${encodeURIComponent(id)}`, { method: 'PUT', body: { statusAkun: 'AKTIF' } });
      showToast(r.message || (r.ok ? 'Diaktifkan.' : 'Gagal.'), r.ok ? 'success' : 'error');
    }
    loadSiswa();
  }
});

function showPasswordNotice(html) {
  let box = document.getElementById('passwordNotice');
  if (!box) { box = document.createElement('div'); box.id = 'passwordNotice'; box.className = 'notice info'; box.style.marginBottom = '12px'; document.getElementById('viewSiswa').insertBefore(box, document.querySelector('#viewSiswa .filters')); }
  box.innerHTML = html + ' <button class="btn btn-ghost btn-sm" id="dismissPwNotice" style="margin-left:8px;">Tutup</button>';
  box.querySelector('#dismissPwNotice').addEventListener('click', () => box.remove());
}

siswaForm.addEventListener('submit', async e => {
  e.preventDefault();
  const id = document.getElementById('fIdSiswa').value;
  const body = {
    nis: document.getElementById('fNis').value.trim(),
    nisn: document.getElementById('fNisn').value.trim(),
    namaLengkap: document.getElementById('fNama').value.trim(),
    kelas: document.getElementById('fKelas').value.trim(),
    jurusan: document.getElementById('fJurusan').value.trim(),
    noHp: document.getElementById('fHp').value.trim(),
    username: document.getElementById('fUsername').value.trim() || undefined,
    statusAkun: document.getElementById('fStatus').value
  };
  const pw = document.getElementById('fPassword').value;
  if (pw) body.password = pw;
  const r = id
    ? await API.call(`/api/admin/siswa/${encodeURIComponent(id)}`, { method: 'PUT', body })
    : await API.call('/api/admin/siswa', { method: 'POST', body });
  if (r.ok) {
    closeSiswaModal();
    if (r.passwordAwal) showPasswordNotice(`Password awal siswa baru: <b>${escapeHtml(r.passwordAwal)}</b>`);
    showToast(r.message || 'Tersimpan.', 'success');
    loadSiswa();
  } else showToast(r.message || 'Gagal menyimpan.', 'error');
});

/* Impor CSV */
document.getElementById('importCsvInput').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  const text = await file.text();
  e.target.value = '';
  const rows = parseCsv(text);
  if (!rows.length) { showToast('CSV kosong / format tidak dikenali.', 'error'); return; }
  if (!confirm(`Impor ${rows.length} baris siswa? Baris dengan NIS yang sudah ada akan diperbarui.`)) return;
  const r = await API.call('/api/admin/siswa/import', { method: 'POST', body: { rows } });
  if (r.ok) { showToast(r.message, 'success'); if (r.errors && r.errors.length) console.warn('Import errors:', r.errors); loadSiswa(); }
  else showToast(r.message || 'Impor gagal.', 'error');
});
function parseCsv(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];
  const split = line => {
    const out = []; let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQ) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
      else if (ch === '"') inQ = true;
      else if (ch === ',' || ch === ';') { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.trim());
  };
  const headers = split(lines[0]).map(h => h.toLowerCase().replace(/\s+/g, '_'));
  return lines.slice(1).map(line => {
    const cols = split(line);
    const obj = {};
    headers.forEach((h, i) => { obj[h] = cols[i] ?? ''; });
    return obj;
  });
}

/* Unduh CSV — mode jembatan (Google): ambil teks CSV via bridge -> Blob.
   Mode klasik: fetch langsung dengan Bearer seperti sebelumnya. */
async function downloadWithAuth(url, filename) {
  if (typeof BRIDGE_MODE !== 'undefined' && BRIDGE_MODE) {
    const r = await API.call(url, { method: 'GET' });
    if (!r || !r.csv) { showToast('Gagal mengunduh berkas.', 'error'); return; }
    const blob = new Blob([r.csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename || r.filename || 'unduhan.csv'; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    return;
  }
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + API.token() } });
  if (!res.ok) { showToast('Gagal mengunduh berkas.', 'error'); return; }
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
document.getElementById('btnExportSiswa').addEventListener('click', () => downloadWithAuth('/api/admin/siswa/export.csv', 'data-siswa-sma1muntilan.csv'));

/* =================================================================
 * LAPORAN & REKAP
 * =============================================================== */
const repFrom = document.getElementById('repFrom');
const repTo = document.getElementById('repTo');
(function initReportDates() {
  const now = new Date();
  const to = todayJakarta();
  const d = new Date(now.getTime() - 29 * 86400000);
  repTo.value = to;
  repFrom.value = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
})();

function reportQuery() {
  return new URLSearchParams({ from: repFrom.value, to: repTo.value, kelas: document.getElementById('repKelas').value, status: document.getElementById('repStatus').value, q: document.getElementById('repQuery').value.trim() }).toString();
}

async function runReport() {
  const r = await API.call('/api/admin/report?' + reportQuery());
  if (!r.ok) { showToast(r.message || 'Gagal memuat laporan.', 'error'); return; }
  const s = r.summary;
  document.getElementById('repSummary').innerHTML = [
    ['HADIR', s.HADIR, 'b-hadir'], ['TERLAMBAT', s.TERLAMBAT, 'b-terlambat'], ['IZIN', s.IZIN, 'b-izin'],
    ['SAKIT', s.SAKIT, 'b-sakit'], ['ALPA', s.ALPA, 'b-alpa'], ['DINAS', s['DINAS SEKOLAH'], 'b-dinas'], ['TOTAL', s.TOTAL, 'b-belum']
  ].map(([l, n, cls]) => `<span class="stat-chip"><span class="badge ${cls}">${l}</span><b>${n}</b></span>`).join('');
  document.getElementById('printPeriode').textContent = `Periode: ${fmtTanggalID(repFrom.value)} — ${fmtTanggalID(repTo.value)}${document.getElementById('repKelas').value ? ' • Kelas ' + document.getElementById('repKelas').value : ''}`;
  const tbody = document.getElementById('repBody');
  if (!r.rows.length) { tbody.innerHTML = '<tr><td colspan="9" class="muted">Tidak ada data pada periode/filter ini.</td></tr>'; return; }
  const shown = r.rows.slice(0, 1500);
  tbody.innerHTML = shown.map((a, i) => `<tr>
    <td>${i + 1}</td><td>${escapeHtml(a.tanggal)}</td><td>${escapeHtml(a.nis)}</td><td>${escapeHtml(a.namaSiswa)}</td><td>${escapeHtml(a.kelas)}</td>
    <td>${a.jamMasuk ? escapeHtml(a.jamMasuk.slice(0, 5)) : '—'}</td><td>${a.jamPulang ? escapeHtml(a.jamPulang.slice(0, 5)) : '—'}</td>
    <td>${badgeStatus(a.statusKehadiran)}</td><td>${escapeHtml(a.keterangan || '')}</td>
  </tr>`).join('') + (r.rows.length > shown.length ? `<tr><td colspan="9" class="muted">Menampilkan 1500 dari ${r.rows.length} baris — unduh CSV untuk data lengkap.</td></tr>` : '');
}
document.getElementById('btnRunReport').addEventListener('click', runReport);
document.getElementById('btnDownloadCsv').addEventListener('click', () => downloadWithAuth('/api/admin/report.csv?' + reportQuery(), `rekap-absensi_${repFrom.value}_${repTo.value}.csv`));
document.getElementById('btnPrintReport').addEventListener('click', () => { runReport().then(() => window.print()); });
document.getElementById('btnAutoAlpa').addEventListener('click', async () => {
  const tanggal = repTo.value;
  if (!confirm(`Buat catatan ALPA untuk SEMUA siswa aktif yang belum punya catatan pada ${tanggal}?`)) return;
  const r = await API.call('/api/admin/absensi/auto-alpa', { method: 'POST', body: { tanggal } });
  showToast(r.ok ? r.message : (r.message || 'Gagal.'), r.ok ? 'success' : 'error');
  if (r.ok) runReport();
});

/* =================================================================
 * PENGATURAN
 * =============================================================== */
let holidaysCache = [];

async function loadSettings() {
  const r = await API.call('/api/admin/pengaturan');
  if (!r.ok) return;
  const s = r.settings;
  document.getElementById('setNama').value = s.namaSekolah || '';
  document.getElementById('setAlamat').value = s.alamatSekolah || '';
  document.getElementById('setTP').value = s.tahunPelajaran || '';
  document.getElementById('setSem').value = s.semester || 'Ganjil';
  document.getElementById('setLat').value = s.latitudeSekolah;
  document.getElementById('setLng').value = s.longitudeSekolah;
  document.getElementById('setRadius').value = s.radiusAbsensi;
  document.getElementById('setAcc').value = s.akurasiGpsMax;
  document.getElementById('setJamMulai').value = s.jamMulaiAbsen;
  document.getElementById('setBatasTelat').value = s.batasTerlambat;
  document.getElementById('setAkhirMasuk').value = s.akhirAbsenMasuk;
  document.getElementById('setJamPulang').value = s.jamMulaiPulang;
  document.getElementById('setAkhirPulang').value = s.akhirAbsenPulang;
  document.getElementById('setScriptUrl').value = s.sheetsWebappUrl || '';
  document.getElementById('setSheetId').value = s.spreadsheetId || '';
  document.getElementById('setFolderId').value = s.driveFolderId || '';
  document.getElementById('setSecret').value = s.sheetsSecret || '';
  document.getElementById('logoPreview').src = s.logoUrl || '/assets/logo-smanda.png';
  holidaysCache = Array.isArray(s.holidays) ? [...s.holidays] : [];
  renderHolidays();
  updateOsmLink();
}

function renderHolidays() {
  const box = document.getElementById('holidayList');
  if (!holidaysCache.length) { box.innerHTML = '<p class="muted">Belum ada hari libur terdaftar.</p>'; return; }
  box.innerHTML = holidaysCache.slice().sort((a, b) => a.tanggal.localeCompare(b.tanggal)).map(h => `
    <div class="stat-chip" style="justify-content:space-between;"><span><b>${escapeHtml(h.tanggal)}</b> — ${escapeHtml(h.keterangan || '')}</span>
    <button type="button" class="btn btn-ghost btn-sm" data-tgl="${escapeHtml(h.tanggal)}">Hapus</button></div>`).join('');
  box.querySelectorAll('button[data-tgl]').forEach(b => b.addEventListener('click', () => { holidaysCache = holidaysCache.filter(h => h.tanggal !== b.dataset.tgl); renderHolidays(); }));
}
document.getElementById('btnAddHoliday').addEventListener('click', () => {
  const t = document.getElementById('holidayDate').value;
  const note = document.getElementById('holidayNote').value.trim();
  if (!t) { showToast('Pilih tanggal libur.', 'error'); return; }
  holidaysCache = holidaysCache.filter(h => h.tanggal !== t);
  holidaysCache.push({ tanggal: t, keterangan: note || 'Hari libur' });
  document.getElementById('holidayDate').value = ''; document.getElementById('holidayNote').value = '';
  renderHolidays();
});

function updateOsmLink() {
  const lat = document.getElementById('setLat').value, lng = document.getElementById('setLng').value;
  document.getElementById('btnOpenOsm').href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}
document.getElementById('setLat').addEventListener('input', updateOsmLink);
document.getElementById('setLng').addEventListener('input', updateOsmLink);

document.getElementById('btnGetMyLocation').addEventListener('click', () => {
  if (!navigator.geolocation) { showToast('Browser tidak mendukung GPS.', 'error'); return; }
  showToast('Mengambil posisi… berdirilah di titik utama sekolah.', 'info');
  navigator.geolocation.getCurrentPosition(pos => {
    document.getElementById('setLat').value = pos.coords.latitude.toFixed(7);
    document.getElementById('setLng').value = pos.coords.longitude.toFixed(7);
    document.getElementById('setAcc').value = Math.min(1000, Math.max(10, Math.round(pos.coords.accuracy)));
    updateOsmLink();
    showToast('Titik sekolah diisi dari GPS perangkat ini. Jangan lupa Simpan.', 'success');
  }, err => showToast('Gagal mengambil lokasi: ' + (err.message || 'izin ditolak'), 'error'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
});

document.getElementById('logoInput').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  if (file.size > 2 * 1024 * 1024) { showToast('Logo maksimal 2 MB.', 'error'); return; }
  const reader = new FileReader();
  reader.onload = async () => {
    const r = await API.call('/api/admin/pengaturan/logo', { method: 'POST', body: { dataUrl: reader.result } });
    if (r.ok) { document.getElementById('logoPreview').src = r.logoUrl + '?t=' + Date.now(); showToast('Logo sekolah diperbarui.', 'success'); }
    else showToast(r.message || 'Gagal mengunggah logo.', 'error');
  };
  reader.readAsDataURL(file);
});

document.getElementById('settingsForm').addEventListener('submit', async e => {
  e.preventDefault();
  const body = {
    namaSekolah: document.getElementById('setNama').value.trim(),
    alamatSekolah: document.getElementById('setAlamat').value.trim(),
    tahunPelajaran: document.getElementById('setTP').value.trim(),
    semester: document.getElementById('setSem').value,
    latitudeSekolah: Number(document.getElementById('setLat').value),
    longitudeSekolah: Number(document.getElementById('setLng').value),
    radiusAbsensi: Number(document.getElementById('setRadius').value),
    akurasiGpsMax: Number(document.getElementById('setAcc').value),
    jamMulaiAbsen: document.getElementById('setJamMulai').value,
    batasTerlambat: document.getElementById('setBatasTelat').value,
    akhirAbsenMasuk: document.getElementById('setAkhirMasuk').value,
    jamMulaiPulang: document.getElementById('setJamPulang').value,
    akhirAbsenPulang: document.getElementById('setAkhirPulang').value,
    sheetsWebappUrl: document.getElementById('setScriptUrl').value.trim(),
    spreadsheetId: document.getElementById('setSheetId').value.trim(),
    driveFolderId: document.getElementById('setFolderId').value.trim(),
    sheetsSecret: document.getElementById('setSecret').value.trim(),
    holidays: holidaysCache
  };
  const r = await API.call('/api/admin/pengaturan', { method: 'PUT', body });
  if (r.ok) { showToast('Pengaturan tersimpan.', 'success'); loadSettings(); } else showToast(r.message || 'Gagal menyimpan.', 'error');
});

document.getElementById('btnTestSheets').addEventListener('click', async () => {
  const out = document.getElementById('sheetsTestResult');
  out.textContent = 'Menguji koneksi ke Google…';
  const r = await API.call('/api/admin/sheets/test', { method: 'POST' });
  const res = r.result || {};
  out.innerHTML = res.ok
    ? `<span class="badge b-ok">Terhubung ✓</span> ${escapeHtml(res.message || '')}${res.spreadsheet ? ' • Spreadsheet: <b>' + escapeHtml(res.spreadsheet) + '</b>' : ''}${res.folder ? ' • Folder Drive: <b>' + escapeHtml(res.folder) + '</b>' : ''}`
    : `<span class="badge b-alpa">Gagal</span> ${escapeHtml(res.message || r.message || 'Periksa URL & secret.')}`;
});
document.getElementById('btnSetupSheets').addEventListener('click', async () => {
  const out = document.getElementById('sheetsTestResult');
  out.textContent = 'Membuat struktur sheet di Google Spreadsheet…';
  const r = await API.call('/api/admin/sheets/setup', { method: 'POST' });
  const res = r.result || {};
  out.innerHTML = res.ok ? `<span class="badge b-ok">Selesai ✓</span> ${escapeHtml(res.message || '5 sheet dibuat/diverifikasi.')}` : `<span class="badge b-alpa">Gagal</span> ${escapeHtml(res.message || '')}`;
});
document.getElementById('btnSyncSiswa').addEventListener('click', async () => {
  if (!confirm('Unduh data siswa dari sheet DATA_SISWA dan sinkronkan ke aplikasi?')) return;
  const out = document.getElementById('sheetsTestResult');
  out.textContent = 'Menyinkronkan data siswa…';
  const r = await API.call('/api/admin/sheets/sync-siswa', { method: 'POST' });
  out.innerHTML = r.ok ? `<span class="badge b-ok">Selesai ✓</span> ${escapeHtml(r.message)}` : `<span class="badge b-alpa">Gagal</span> ${escapeHtml(r.message || '')}`;
  if (r.ok) loadSiswa();
});

/* =================================================================
 * AKUN ADMIN & LOG
 * =============================================================== */
async function loadAdmins() {
  const r = await API.call('/api/admin/admins');
  if (!r.ok) return;
  document.getElementById('adminBody').innerHTML = r.rows.map(a => `<tr>
    <td><b>${escapeHtml(a.username)}</b></td><td>${escapeHtml(a.namaAdmin)}</td><td>${escapeHtml(a.levelAkses)}</td>
    <td>${a.statusAkun === 'AKTIF' ? '<span class="badge b-ok">Aktif</span>' : '<span class="badge b-alpa">Nonaktif</span>'}</td>
    <td>${a.idAdmin === user.id ? '<span class="muted">(Anda)</span>' : `<button class="btn btn-ghost btn-sm" data-id="${escapeHtml(a.idAdmin)}" data-status="${a.statusAkun}">${a.statusAkun === 'AKTIF' ? 'Nonaktifkan' : 'Aktifkan'}</button>`}</td>
  </tr>`).join('');
}
document.getElementById('adminBody').addEventListener('click', async e => {
  const b = e.target.closest('button[data-id]'); if (!b) return;
  const r = await API.call(`/api/admin/admins/${encodeURIComponent(b.dataset.id)}/toggle-status`, { method: 'POST' });
  showToast(r.message || (r.ok ? 'OK' : 'Gagal'), r.ok ? 'success' : 'error');
  loadAdmins();
});
const adminModal = document.getElementById('adminModal');
document.getElementById('btnAddAdmin').addEventListener('click', () => adminModal.classList.add('open'));
document.getElementById('btnCloseAdminModal').addEventListener('click', () => adminModal.classList.remove('open'));
document.getElementById('btnCancelAdmin').addEventListener('click', () => adminModal.classList.remove('open'));
document.getElementById('adminForm').addEventListener('submit', async e => {
  e.preventDefault();
  const r = await API.call('/api/admin/admins', { method: 'POST', body: { namaAdmin: document.getElementById('aNama').value.trim(), username: document.getElementById('aUsername').value.trim(), levelAkses: document.getElementById('aLevel').value, password: document.getElementById('aPassword').value } });
  if (r.ok) { showToast('Akun admin dibuat.', 'success'); adminModal.classList.remove('open'); e.target.reset(); loadAdmins(); } else showToast(r.message || 'Gagal.', 'error');
});

async function loadLogs() {
  const r = await API.call('/api/admin/logs?limit=200');
  if (!r.ok) return;
  document.getElementById('logsBody').innerHTML = r.rows.map(l => `<tr>
    <td style="white-space:nowrap;">${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(l.waktu))}</td>
    <td>${escapeHtml(l.username)}</td><td><b>${escapeHtml(l.aktivitas)}</b></td><td>${escapeHtml(l.keterangan || '')}</td><td>${escapeHtml(l.ipAddress || '')}</td><td class="muted" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(l.perangkat || '')}">${escapeHtml(l.perangkat || '')}</td>
  </tr>`).join('') || '<tr><td colspan="6" class="muted">Belum ada log.</td></tr>';
}
document.getElementById('btnRefreshLogs').addEventListener('click', loadLogs);

/* ============ init ============ */
loadDashboard();
setInterval(() => { if (document.getElementById('viewDashboard').classList.contains('active')) loadDashboard(); }, 60000);
