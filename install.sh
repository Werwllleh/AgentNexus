#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

echo "=== AgentNexus Quick Server Setup ==="

# 1. Check Node.js >= 22 (required for built-in node:sqlite)
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 22+ is required. Install Node.js 22+ and re-run."
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js 22+ is required (found $(node -v)). Built-in node:sqlite requires Node 22+."
  exit 1
fi
echo "[1/5] Node.js $(node -v) OK"

# 2. Check Python 3 (used by pty_bridge.py for built-in terminal & interactive CLI auth)
if ! command -v python3 >/dev/null 2>&1; then
  echo "Warning: python3 not found. Built-in PTY terminal and interactive CLI auth require python3."
else
  echo "[2/5] $(python3 --version) OK"
fi

# 3. Install backend & frontend dependencies
echo "[3/5] Installing server & client dependencies..."
npm --prefix server install --no-audit --no-fund
npm --prefix client install --no-audit --no-fund

# 4. Build frontend bundle
echo "[4/5] Building frontend bundle..."
npm run build:client

# 5. Bootstrap .env and server/data directory
mkdir -p server/data
if [ ! -f .env ]; then
  cp .env.example .env
  RAND_PASS="$(node -e "console.log(require('node:crypto').randomBytes(12).toString('base64url'))")"
  sed -i "s|^APP_PASSWORD=.*|APP_PASSWORD=${RAND_PASS}|" .env
  chmod 600 .env
  echo "[5/5] Created .env with generated credentials:"
  echo "      Login:    admin"
  echo "      Password: ${RAND_PASS}"
  echo "      (Change anytime in .env or via: npm run set-password)"
else
  echo "[5/5] Existing .env preserved"
fi

echo ""
echo "Setup complete! Start AgentNexus with:"
if command -v pm2 >/dev/null 2>&1; then
  echo "  pm2 start ecosystem.config.cjs && pm2 save"
else
  echo "  npm start"
fi
echo "Then open http://127.0.0.1:3050"
