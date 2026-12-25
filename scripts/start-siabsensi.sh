#!/bin/bash
# SIABSENSI - Backend + Cloudflare Tunnel (Linux/macOS)
cd "$(dirname "$0")/../backend"
if [ ! -d node_modules ]; then echo "[1/3] npm install..."; npm install; fi
export SHEETS_WEBAPP_URL="https://script.google.com/macros/s/AKfycbx5q9ehEIM9P16YCIWk-n9Dbe1lSg2ldLB9LJYpK15JjlkLJMVpdz86xWVmgDaHgxQ/exec"
export SHEETS_SECRET="smansa1-muntilan"
echo "[2/3] Backend di http://localhost:8080"
nohup npm start > /tmp/siabsensi-backend.log 2>&1 &
sleep 3
echo "[3/3] Tunnel..."
if ! command -v cloudflared >/dev/null; then echo "Install cloudflared dulu: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"; exit 1; fi
cloudflared tunnel --url http://localhost:8080
