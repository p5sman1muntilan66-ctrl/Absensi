/* siswa.js — Dashboard siswa & alur absensi (LOGIN → GPS → SELFIE → KIRIM) */
'use strict';

const user = requireRole('siswa');
if (!user) throw new Error('redirect');

wireClock(document.getElementById('tbClock'), document.getElementById('tbDate'));
document.getElementById('btnLogout').addEventListener('click', () => API.logout());

/* Logo sekolah (ikut pengaturan admin) */
fetch(apiUrl('/api/public/sekolah')).then(r => r.json()).then(d => {
  if (d.ok) {
    document.getElementById('tbLogo').src = d.logoUrl;
    const meta = document.querySelector('.tb-sub');
    if (meta) meta.textContent = `SIABSENSI ${d.tahunPelajaran} • Semester ${d.semester}`;
  }
}).catch(() => {});

let DASH = null;

/* ============ Render dashboard ============ */
async function loadDashboard() {
  const r = await API.call('/api/siswa/dashboard');
  if (!r.ok) return;
  DASH = r;
  const u = r.user;
  document.getElementById('welcomeName').textContent = u.nama;
  document.getElementById('welcomeMeta').textContent = `NIS ${u.nis} • NISN ${u.nisn || '-'} • Kelas ${u.kelas} • ${u.jurusan || '-'}`;
  document.getElementById('idNama').textContent = u.nama;
  document.getElementById('idNis').textContent = u.nis;
  document.getElementById('idNisn').textContent = u.nisn || '-';
  document.getElementById('idKelas').textContent = u.kelas;
  document.getElementById('idJurusan').textContent = u.jurusan || '';
  document.getElementById('idAvatar').textContent = initials(u.nama);
  document.getElementById('tbAvatar').textContent = initials(u.nama);
  document.getElementById('absenTanggal').textContent = '• ' + fmtTanggalID(r.waktu.isoDate);

  // Status hari ini
  const statusEl = document.getElementById('todayStatusChip');
  if (r.hariIni) statusEl.innerHTML = `${badgeStatus(r.hariIni.statusKehadiran)} ${r.sudahMasuk ? '• Masuk ' + (r.hariIni.jamMasuk || '') : ''}${r.sudahPulang ? ' • Pulang ' + (r.hariIni.jamPulang || '') : ''}`;
  else statusEl.innerHTML = '<span class="badge b-belum">Belum Absen</span>';

  // Banner hari libur
  const hb = document.getElementById('holidayBanner');
  if (r.hariLibur) { hb.style.display = 'block'; hb.innerHTML = `<b>Hari libur:</b> ${escapeHtml(r.hariLibur.keterangan || r.hariLibur.tanggal)}. Tombol absensi dinonaktifkan.`; } else hb.style.display = 'none';

  // Tombol absen
  renderAbsenButtons(r);

  // Rekap pribadi
  const rekap = [
    ['Hadir', r.rekap.hadir, 'b-hadir'], ['Terlambat', r.rekap.terlambat, 'b-terlambat'], ['Izin', r.rekap.izin, 'b-izin'],
    ['Sakit', r.rekap.sakit, 'b-sakit'], ['Alpa', r.rekap.alpa, 'b-alpa'], ['Dinas', r.rekap.dinas, 'b-dinas']
  ];
  document.getElementById('rekapGrid').innerHTML = rekap.map(([label, n, cls]) => `
    <div class="card" style="box-shadow:none;text-align:center;padding:12px 6px;background:#fbfdff;">
      <div style="font-size:26px;font-weight:800;color:var(--navy-800);font-variant-numeric:tabular-nums;">${n}</div>
      <span class="badge ${cls}">${label}</span>
    </div>`).join('');

  loadRiwayat();
}

function renderAbsenButtons(r) {
  const mBtn = document.getElementById('btnAbsenMasuk');
  const pBtn = document.getElementById('btnAbsenPulang');
  const holiday = !!r.hariLibur;
  // MASUK
  if (r.sudahMasuk) {
    mBtn.classList.add('done'); mBtn.classList.remove('absen-masuk');
    document.getElementById('masukLabel').textContent = 'SUDAH ABSEN';
    document.getElementById('masukTime').textContent = '✓ Pukul ' + (r.hariIni.jamMasuk || '') + ' WIB';
    mBtn.setAttribute('aria-disabled', 'true');
  } else if (holiday) {
    mBtn.classList.add('locked'); mBtn.classList.remove('absen-masuk');
    document.getElementById('masukLabel').textContent = 'HARI LIBUR';
    document.getElementById('masukTime').textContent = 'Absensi ditutup';
    mBtn.setAttribute('aria-disabled', 'true');
  } else {
    mBtn.classList.remove('done', 'locked'); mBtn.classList.add('absen-masuk');
    document.getElementById('masukLabel').textContent = 'ABSEN MASUK';
    document.getElementById('masukTime').textContent = 'Dibuka pukul ' + r.pengaturan.jamMulaiAbsen + ' WIB';
    mBtn.removeAttribute('aria-disabled');
  }
  // PULANG
  if (r.sudahPulang) {
    pBtn.classList.add('done'); pBtn.classList.remove('absen-pulang');
    document.getElementById('pulangLabel').textContent = 'SUDAH PULANG';
    document.getElementById('pulangTime').textContent = '✓ Pukul ' + (r.hariIni.jamPulang || '') + ' WIB';
    pBtn.setAttribute('aria-disabled', 'true');
  } else if (holiday) {
    pBtn.classList.add('locked'); pBtn.classList.remove('absen-pulang');
    document.getElementById('pulangLabel').textContent = 'HARI LIBUR';
    document.getElementById('pulangTime').textContent = 'Absensi ditutup';
    pBtn.setAttribute('aria-disabled', 'true');
  } else if (!r.sudahMasuk) {
    pBtn.classList.add('locked'); pBtn.classList.remove('absen-pulang');
    document.getElementById('pulangLabel').textContent = 'ABSEN PULANG';
    document.getElementById('pulangTime').textContent = 'Absen masuk dulu';
    pBtn.setAttribute('aria-disabled', 'true');
  } else {
    pBtn.classList.remove('done', 'locked'); pBtn.classList.add('absen-pulang');
    document.getElementById('pulangLabel').textContent = 'ABSEN PULANG';
    document.getElementById('pulangTime').textContent = 'Dibuka pukul ' + r.pengaturan.jamMulaiPulang + ' WIB';
    pBtn.removeAttribute('aria-disabled');
  }
}

async function loadRiwayat() {
  const r = await API.call('/api/siswa/riwayat?limit=45');
  if (!r.ok) return;
  const tbody = document.getElementById('riwayatBody');
  if (!r.rows.length) { tbody.innerHTML = '<tr><td colspan="5" class="muted">Belum ada riwayat absensi.</td></tr>'; return; }
  const verifikasiChip = v => v === 'TERVERIFIKASI' ? '<span class="badge b-ok">Terverifikasi</span>' : (v && v !== '-') ? '<span class="badge b-warn">Tinjau</span>' : '<span class="muted">—</span>';
  tbody.innerHTML = r.rows.map(a => `
    <tr>
      <td><b>${fmtTanggalID(a.tanggal).replace(/,/g, '')}</b></td>
      <td>${a.jamMasuk ? '<b>' + escapeHtml(a.jamMasuk.slice(0, 5)) + '</b>' : '—'}</td>
      <td>${a.jamPulang ? '<b>' + escapeHtml(a.jamPulang.slice(0, 5)) + '</b>' : '—'}</td>
      <td>${badgeStatus(a.statusKehadiran)}</td>
      <td>${verifikasiChip(a.statusVerifikasi)}</td>
    </tr>`).join('');
}

/* Ubah password */
document.getElementById('changePassForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const lama = document.getElementById('passLama').value;
  const baru = document.getElementById('passBaru').value;
  const r = await API.call('/api/auth/change-password', { method: 'POST', body: { passwordLama: lama, passwordBaru: baru } });
  if (r.ok) { showToast('Password berhasil diubah.', 'success'); e.target.reset(); }
  else showToast(r.message || 'Gagal mengubah password.', 'error');
});

/* ============================================================
   ALUR ABSENSI: GPS → SELFIE → KIRIM
   ============================================================ */
const modal = document.getElementById('absenModal');
const stepGps = document.getElementById('stepGps');
const stepCamera = document.getElementById('stepCamera');
const stepResult = document.getElementById('stepResult');
const btnNext = document.getElementById('btnModalNext');
const btnCapture = document.getElementById('btnCapture');
const btnRetake = document.getElementById('btnRetake');
const btnSend = document.getElementById('btnSendAbsen');
const btnDone = document.getElementById('btnDone');
const btnCancel = document.getElementById('btnModalCancel');

let flow = { tipe: null, gps: null, photo: null, stream: null };

function openFlow(tipe) {
  if (!DASH) return;
  if (DASH.hariLibur) { showToast('Hari ini hari libur — absensi ditutup.', 'error'); return; }
  if (tipe === 'masuk' && DASH.sudahMasuk) { showToast('Anda sudah absen masuk hari ini.', 'error'); return; }
  if (tipe === 'pulang') {
    if (!DASH.sudahMasuk) { showToast('Absen masuk dulu sebelum absen pulang.', 'error'); return; }
    if (DASH.sudahPulang) { showToast('Anda sudah absen pulang hari ini.', 'error'); return; }
  }
  flow = { tipe, gps: null, photo: null, stream: null };
  document.getElementById('absenModalTitle').textContent = tipe === 'masuk' ? 'Verifikasi Absen Masuk' : 'Verifikasi Absen Pulang';
  showStep('gps');
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
  startGps();
}
function closeFlow() {
  stopCamera();
  modal.classList.remove('open');
  document.body.style.overflow = '';
}
function showStep(which) {
  stepGps.style.display = which === 'gps' ? 'block' : 'none';
  stepCamera.style.display = which === 'camera' ? 'block' : 'none';
  stepResult.style.display = which === 'result' ? 'block' : 'none';
  btnNext.style.display = which === 'gps' ? 'inline-flex' : 'none';
  btnCapture.style.display = which === 'camera' && !flow.photo ? 'inline-flex' : 'none';
  btnRetake.style.display = which === 'camera' && flow.photo ? 'inline-flex' : 'none';
  btnSend.style.display = which === 'camera' && flow.photo ? 'inline-flex' : 'none';
  btnCancel.style.display = which === 'result' ? 'none' : 'inline-flex';
  btnDone.style.display = which === 'result' ? 'inline-flex' : 'none';
  btnDone.disabled = true;
  btnCancel.textContent = which === 'camera' ? 'Kembali ke GPS' : 'Batal';
}

document.getElementById('btnAbsenMasuk').addEventListener('click', () => openFlow('masuk'));
document.getElementById('btnAbsenPulang').addEventListener('click', () => openFlow('pulang'));
document.getElementById('btnCloseModal').addEventListener('click', closeFlow);
modal.addEventListener('click', e => { if (e.target === modal) closeFlow(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal.classList.contains('open')) closeFlow(); });

btnCancel.addEventListener('click', () => {
  if (stepCamera.style.display === 'block') { stopCamera(); showStep('gps'); }
  else closeFlow();
});
btnDone.addEventListener('click', () => { closeFlow(); loadDashboard(); });
btnNext.addEventListener('click', () => { if (flow.gps) { showStep('camera'); startCamera(); } });

/* Haversine sisi klien (hanya untuk tampilan; server menghitung ulang) */
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/* ---------- STEP 1: GPS ---------- */
function setGpsProgress(pct) { document.getElementById('gpsProgress').style.width = pct + '%'; }
async function startGps() {
  btnNext.disabled = true;
  const txt = document.getElementById('gpsStatusText');
  const setRow = (id, v) => document.getElementById(id).textContent = v;
  txt.textContent = 'Meminta izin akses lokasi GPS…';
  setGpsProgress(20);
  ['geoLat', 'geoLng', 'geoAcc', 'geoDist'].forEach(id => setRow(id, '—'));
  setRow('geoRadius', `±${DASH.pengaturan.radiusAbsensi} m`);

  if (!('geolocation' in navigator)) { txt.textContent = 'Perangkat/browser ini tidak mendukung GPS.'; showToast('GPS tidak ditemukan di perangkat ini.', 'error'); return; }

  const onPos = pos => {
    const { latitude, longitude, accuracy } = pos.coords;
    const jarak = haversine(latitude, longitude, DASH.pengaturan.latitudeSekolah, DASH.pengaturan.longitudeSekolah);
    flow.gps = { latitude, longitude, akurasi: Math.round(accuracy), jarak: Math.round(jarak) };
    setRow('geoLat', latitude.toFixed(7));
    setRow('geoLng', longitude.toFixed(7));
    setRow('geoAcc', `±${Math.round(accuracy)} m`);
    setRow('geoDist', `${Math.round(jarak)} m`);
    setGpsProgress(100);
    const radius = DASH.pengaturan.radiusAbsensi;
    const accMax = DASH.pengaturan.akurasiGpsMax;
    if (accuracy > accMax) {
      txt.textContent = `Akurasi GPS belum mencukupi (±${Math.round(accuracy)} m, maks ${accMax} m).`;
      showToast('Akurasi GPS belum mencukupi. Pindah ke area terbuka.', 'error');
      btnNext.disabled = true;
      return;
    }
    if (jarak > radius) {
      txt.textContent = `Anda berada di luar radius sekolah (${Math.round(jarak)} m).`;
      showToast('Lokasi di luar radius sekolah. Absensi tidak bisa dilanjutkan.', 'error');
      btnNext.disabled = true;
      return;
    }
    txt.innerHTML = '<b style="color:var(--green)">Lokasi berhasil diverifikasi ✓</b>';
    showToast('Lokasi berhasil diverifikasi.', 'success');
    btnNext.disabled = false;
  };
  const onErr = err => {
    setGpsProgress(0);
    const code = err && err.code;
    const msg = code === 1 ? 'Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini di pengaturan browser, lalu coba lagi.'
      : code === 2 ? 'GPS tidak ditemukan / sinyal lemah. Aktifkan GPS & coba di area terbuka.'
      : 'Waktu permintaan lokasi habis. Coba lagi.';
    txt.textContent = msg;
    showToast(msg, 'error');
    btnNext.disabled = true;
  };
  navigator.geolocation.getCurrentPosition(onPos, onErr, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  setGpsProgress(55);
  setTimeout(() => { if (!flow.gps) setGpsProgress(80); }, 4000);
  setTimeout(() => { if (!flow.gps) setGpsProgress(92); }, 10000);
}

/* ---------- STEP 2: KAMERA + SELFIE ---------- */
const camVideo = document.getElementById('camVideo');
const camCanvas = document.getElementById('camCanvas');
const photoPreview = document.getElementById('photoPreview');
const cameraStage = document.getElementById('cameraStage');
const lightingChip = () => document.getElementById('chipLight');
const faceChip = () => document.getElementById('chipFaces');
let faceDetector = null;
try { if ('FaceDetector' in window) faceDetector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 2 }); } catch (_) { faceDetector = null; }

async function startCamera() {
  showStep('camera');
  document.getElementById('cameraNote').textContent = faceDetector ? 'Kamera depan aktif. Foto diambil langsung — bukan dari galeri.' : 'Kamera aktif. Browser ini tidak mendukung deteksi wajah otomatis — pastikan wajah jelas & seorang diri.';
  try {
    flow.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 1280 } }, audio: false });
    camVideo.srcObject = flow.stream;
    startQualityLoop();
    showToast('Kamera depan aktif.', 'success');
  } catch (e) {
    const msg = (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'Kamera tidak dapat diakses. Izinkan akses kamera untuk situs ini.' : 'Kamera tidak ditemukan / sedang digunakan aplikasi lain.';
    document.getElementById('cameraNote').textContent = msg;
    showToast(msg, 'error');
  }
}
function stopCamera() {
  if (flow.stream) { flow.stream.getTracks().forEach(t => t.stop()); flow.stream = null; }
  if (qualityTimer) { clearInterval(qualityTimer); qualityTimer = null; }
}

let qualityTimer = null;
function frameStats() {
  const c = camCanvas, v = camVideo;
  if (!v.videoWidth) return null;
  c.width = 160; c.height = Math.round(160 * v.videoHeight / v.videoWidth);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(v, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  return { brightness: sum / (data.length / 4) };
}
function startQualityLoop() {
  if (qualityTimer) clearInterval(qualityTimer);
  qualityTimer = setInterval(async () => {
    if (flow.photo) return;
    const st = frameStats();
    if (st) {
      const l = lightingChip();
      if (st.brightness < 55) { l.textContent = 'Cahaya kurang'; l.className = 'chip bad'; }
      else if (st.brightness > 245) { l.textContent = 'Cahaya berlebih'; l.className = 'chip bad'; }
      else { l.textContent = 'Cahaya cukup'; l.className = 'chip ok'; }
    }
    if (faceDetector) {
      try {
        const faces = await faceDetector.detect(camVideo);
        const f = faceChip();
        if (faces.length === 0) { f.textContent = 'Wajah tidak terdeteksi'; f.className = 'chip bad'; }
        else if (faces.length > 1) { f.textContent = 'Lebih dari 1 wajah'; f.className = 'chip bad'; }
        else { f.textContent = '1 wajah terdeteksi'; f.className = 'chip ok'; }
      } catch (_) { faceChip().textContent = 'Deteksi wajah tidak tersedia'; faceChip().className = 'chip'; }
    } else { faceChip().textContent = 'Deteksi wajah: manual'; faceChip().className = 'chip'; }
  }, 900);
}

btnCapture.addEventListener('click', async () => {
  if (!camVideo.videoWidth) { showToast('Kamera belum siap.', 'error'); return; }
  // Cek pencahayaan
  const st = frameStats();
  if (st && st.brightness < 55) { showToast('Pencahayaan kurang. Pindah ke tempat lebih terang.', 'error'); return; }
  // Cek wajah bila API tersedia
  if (faceDetector) {
    try {
      const faces = await faceDetector.detect(camVideo);
      if (faces.length === 0) { showToast('Wajah tidak terdeteksi. Posisikan wajah di dalam bingkai.', 'error'); return; }
      if (faces.length > 1) { showToast('Terdeteksi lebih dari satu wajah. Pastikan hanya Anda.', 'error'); return; }
    } catch (_) { /* lanjutkan tanpa deteksi */ }
  }
  // Render selfie (maks 720 px lebar, rasio 3:4)
  const w = Math.min(720, camVideo.videoWidth);
  const h = Math.round(w * 4 / 3);
  camCanvas.width = w; camCanvas.height = h;
  const ctx = camCanvas.getContext('2d');
  // crop tengah menjaga rasio 3:4
  const vw = camVideo.videoWidth, vh = camVideo.videoHeight;
  let sw = vh * (3 / 4), sh = vh, sx = (vw - sw) / 2, sy = 0;
  if (sw > vw) { sw = vw; sh = vw * (4 / 3); sx = 0; sy = (vh - sh) / 2; }
  ctx.drawImage(camVideo, sx, sy, sw, sh, 0, 0, w, h);
  flow.photo = camCanvas.toDataURL('image/jpeg', 0.82);
  photoPreview.src = flow.photo;
  photoPreview.style.display = 'block';
  cameraStage.style.display = 'none';
  if (qualityTimer) { clearInterval(qualityTimer); qualityTimer = null; }
  document.getElementById('cameraNote').textContent = 'Foto selfie diambil. Periksa hasilnya, lalu kirim absensi.';
  showStep('camera'); // refresh tombol
});
btnRetake.addEventListener('click', () => {
  flow.photo = null;
  photoPreview.src = ''; photoPreview.style.display = 'none'; cameraStage.style.display = 'block';
  startQualityLoop();
  showStep('camera');
});
btnSend.addEventListener('click', sendAbsen);

/* ---------- STEP 3: KIRIM ---------- */
async function sendAbsen() {
  if (!flow.gps || !flow.photo) { showToast('Data GPS/selfie belum lengkap.', 'error'); return; }
  showStep('result');
  document.getElementById('sendProgress').style.display = 'block';
  document.getElementById('sendDone').style.display = 'none';
  const r = await API.call('/api/siswa/absen', { method: 'POST', body: { tipe: flow.tipe, latitude: flow.gps.latitude, longitude: flow.gps.longitude, akurasi: flow.gps.akurasi, foto: flow.photo } });
  document.getElementById('sendProgress').style.display = 'none';
  const doneBox = document.getElementById('sendDone');
  doneBox.style.display = 'block';
  const iconWrap = document.getElementById('doneIconWrap');
  if (!r.ok) {
    iconWrap.innerHTML = '<svg viewBox="0 0 24 24" width="52" height="52" fill="none" stroke="#dc2626" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/></svg>';
    document.getElementById('doneTitle').textContent = 'Absensi Gagal';
    document.getElementById('doneTitle').style.color = 'var(--red)';
    document.getElementById('doneTanggal').textContent = '—';
    document.getElementById('doneJam').textContent = '—';
    document.getElementById('doneStatus').innerHTML = `<span class="muted">${escapeHtml(r.message || 'Gagal menyimpan.')}</span>`;
    document.getElementById('doneJarak').textContent = r.jarak ? `${r.jarak} m (radius ${r.radius} m)` : '—';
    document.getElementById('doneSync').textContent = '—';
    showToast(r.message || 'Absensi gagal disimpan.', 'error');
  } else {
    const d = r.data;
    iconWrap.innerHTML = '<svg viewBox="0 0 24 24" width="52" height="52" fill="none" stroke="#16a34a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
    document.getElementById('doneTitle').textContent = r.message;
    document.getElementById('doneTitle').style.color = 'var(--green)';
    document.getElementById('doneTanggal').textContent = fmtTanggalID(d.tanggal);
    document.getElementById('doneJam').textContent = d.jam + ' WIB (' + d.hari + ')';
    document.getElementById('doneStatus').innerHTML = badgeStatus(d.status);
    document.getElementById('doneJarak').textContent = `${d.jarak} m (akurasi ±${d.akurasi} m)`;
    document.getElementById('doneSync').textContent = d.sinkronPesan;
    showToast(r.message, 'success');
  }
  stopCamera();
  btnDone.disabled = false;
}

/* ============ init ============ */
loadDashboard();
setInterval(loadDashboard, 60000); // refresh status tiap menit
