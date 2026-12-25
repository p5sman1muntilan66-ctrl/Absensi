/* login.js — Halaman utama & login (siswa & admin) */
'use strict';

// Jika sudah login, langsung arahkan ke dashboard sesuai peran
(function () {
  const u = API.user();
  if (u && API.token()) window.location.replace(u.role === 'admin' ? 'admin.html' : 'siswa.html');
})();

// Muat identitas sekolah
(async function loadSchool() {
  try {
    const r = await fetch(apiUrl('/api/public/sekolah'));
    const d = await r.json();
    if (d.ok) {
      document.getElementById('brandSchool').textContent = d.namaSekolah;
      document.getElementById('brandTP').textContent = d.tahunPelajaran;
      document.getElementById('brandSem').textContent = d.semester;
      document.getElementById('brandLogo').src = d.logoUrl;
      document.getElementById('mobileLogo').src = d.logoUrl;
      document.title = `Sistem Informasi Absensi Siswa Harian | ${d.namaSekolah}`;
    }
  } catch (_) { /* tampilkan default */ }
})();

// Jam real-time Asia/Jakarta
wireClock(document.getElementById('bigClock'), document.getElementById('bigDate'));

// Toggle tampilkan password
const pass = document.getElementById('password');
document.getElementById('togglePass').addEventListener('click', () => {
  pass.type = pass.type === 'password' ? 'text' : 'password';
});

// Petunjuk login admin
document.getElementById('adminHint').addEventListener('click', (e) => {
  e.preventDefault();
  showToast('Gunakan akun admin yang diberikan sekolah (contoh awal: admin / admin123). Ganti password setelah login pertama.', 'info');
});

// Submit login
const form = document.getElementById('loginForm');
const btn = document.getElementById('btnLogin');
const errBox = document.getElementById('loginError');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errBox.style.display = 'none';
  const username = document.getElementById('username').value.trim();
  const passwordVal = pass.value;
  if (!username || !passwordVal) {
    errBox.textContent = 'Username dan password wajib diisi.';
    errBox.style.display = 'block';
    return;
  }
  btn.disabled = true;
  const original = btn.innerHTML;
  btn.innerHTML = '<span class="spinner"></span> Memproses…';
  try {
    const r = await API.call('/api/auth/login', { method: 'POST', body: { username, password: passwordVal } });
    if (!r.ok) {
      errBox.textContent = r.message || 'Login gagal.';
      errBox.style.display = 'block';
      return;
    }
    API.setSession(r.token, r.user);
    showToast(`Selamat datang, ${r.user.nama}!`, 'success');
    setTimeout(() => API.redirectAfterLogin(r.user.role === 'admin' ? 'admin.html' : 'siswa.html', r.token, r.user), 350);
  } catch (_) { /* ditangani API.call */ } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
});
