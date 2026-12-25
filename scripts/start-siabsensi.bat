@echo off
chcp 65001 >nul
title SIABSENSI
echo =====================================================
echo   SIABSENSI - SMA N 1 Muntilan
echo   Jendela ini biarkan tetap terbuka
echo =====================================================
echo.

if not exist "%~dp0..\backend\package.json" (
  echo [SALAH] Folder "backend" tidak ada di sebelah folder "scripts".
  echo Klik kanan ZIP ^> Extract All, lalu klik 2x file ini dari folder hasil ekstrak.
  echo.
  pause
  exit /b
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum ada. Mencoba pasang otomatis...
  where winget >nul 2>nul && winget install OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  echo.
  echo =====================================================
  echo Jika Node.js berhasil dipasang, TUTUP jendela ini lalu
  echo klik 2x start-siabsensi.bat sekali lagi.
  echo Jika gagal, buka https://nodejs.org lalu install LTS,
  echo restart komputer, lalu klik 2x file ini lagi.
  echo =====================================================
  pause
  exit /b
)

cd /d "%~dp0..\backend"
if not exist node_modules (
  echo [1/2] Pasang komponen (sekali saja, 1-3 menit)...
  call npm install
)

echo [2/2] Menyalakan aplikasi + membuka akses publik...
set SHEETS_WEBAPP_URL=https://script.google.com/macros/s/AKfycbx5q9ehEIM9P16YCIWk-n9Dbe1lSg2ldLB9LJYpK15JjlkLJMVpdz86xWVmgDaHgxQ/exec
set SHEETS_SECRET=smansa1-muntilan
start "SIABSENSI (biarkan terbuka)" cmd /k "npm start"
timeout /t 4 /nobreak >nul
echo.

if not exist "%~dp0cloudflared.exe" where cloudflared >nul 2>nul
if errorlevel 1 (
  if not exist "%~dp0cloudflared.exe" (
    echo Mengunduh tunnel publik (sekali saja, ±20 MB)...
    curl -L -o "%~dp0cloudflared.exe" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
  )
)

echo.
echo =====================================================
echo  Tunggu URL di bawah: https://xxxx.trycloudflare.com
echo  Copy URL itu, lalu edit frontend/js/config.js di GitHub
echo =====================================================
echo.
if exist "%~dp0cloudflared.exe" (
  "%~dp0cloudflared.exe" tunnel --url http://localhost:8080
) else (
  cloudflared tunnel --url http://localhost:8080
)
echo.
echo Tunnel berhenti. Tekan tombol apa pun.
pause
