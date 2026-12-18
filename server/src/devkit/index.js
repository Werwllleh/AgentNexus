import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEVKIT_VERSION = '1.1.0';
const DEVKIT_SCRIPT_PATH = path.join(__dirname, 'anxdevkit.mjs');
const LOCAL_PTY_BRIDGE_PATH = path.resolve(__dirname, '../pty_bridge.py');

export function getDevkitBundle() {
  const scriptBuf = fs.readFileSync(DEVKIT_SCRIPT_PATH);
  const sha256 = crypto.createHash('sha256').update(scriptBuf).digest('hex');
  const ptyBridgeBuf = fs.existsSync(LOCAL_PTY_BRIDGE_PATH)
    ? fs.readFileSync(LOCAL_PTY_BRIDGE_PATH)
    : null;

  return {
    version: DEVKIT_VERSION,
    sha256,
    scriptContent: scriptBuf.toString('utf8'),
    ptyBridgeContent: ptyBridgeBuf ? ptyBridgeBuf.toString('utf8') : null
  };
}

/**
 * Generates the SSH forced-command wrapper (~/.anx-devkit/bin/anx-gateway).
 * Rejects manual terminal invocation and routes ONLY:
 *  - SSH_ORIGINAL_COMMAND="anx-rpc" -> signed NDJSON RPC loop
 *  - SSH_ORIGINAL_COMMAND="anx-pty <signed-token>" -> signed PTY session (when allowPty=true)
 */
export function buildGatewayWrapperScript({ allowPty = true } = {}) {
  const ptyBlock = allowPty
    ? `
case "\${SSH_ORIGINAL_COMMAND:-}" in
  "anx-rpc")
    exec "$NODE_BIN" "$DEVKIT_DIR/anxdevkit.mjs"
    ;;
  anx-pty\\ *)
    TOKEN="\${SSH_ORIGINAL_COMMAND#anx-pty }"
    exec "$NODE_BIN" "$DEVKIT_DIR/anxdevkit.mjs" --pty-auth "$TOKEN"
    ;;
  *)
    echo "Anxdevkit: unauthorized SSH command or direct interactive shell is forbidden." >&2
    exit 126
    ;;
esac
`
    : `
if [ "\${SSH_ORIGINAL_COMMAND:-}" != "anx-rpc" ]; then
  echo "Anxdevkit: unauthorized SSH command or PTY is disabled by server policy." >&2
  exit 126
fi
exec "$NODE_BIN" "$DEVKIT_DIR/anxdevkit.mjs"
`;

  return `#!/usr/bin/env sh
set -eu
# Anxdevkit Forced-Command Gateway (unprivileged user-space)
if [ -z "\${SSH_CONNECTION:-}" ] && [ -z "\${SSH_CLIENT:-}" ]; then
  echo "Anxdevkit: direct terminal launch is strictly forbidden." >&2
  exit 126
fi

DEVKIT_DIR="\${HOME}/.anx-devkit"
export ANXDEVKIT_DIR="$DEVKIT_DIR"

# Resolve Node.js >= 18 (system or portable user-space runtime)
NODE_BIN=""
if [ -x "$DEVKIT_DIR/runtime/node/bin/node" ]; then
  NODE_BIN="$DEVKIT_DIR/runtime/node/bin/node"
elif command -v node >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
elif [ -x "/usr/local/bin/node" ]; then
  NODE_BIN="/usr/local/bin/node"
elif [ -x "$HOME/.nvm/current/bin/node" ]; then
  NODE_BIN="$HOME/.nvm/current/bin/node"
fi

if [ -z "$NODE_BIN" ]; then
  echo "Anxdevkit: Node.js runtime not found." >&2
  exit 127
fi
${ptyBlock}
`;
}

/**
 * Formats the restricted OpenSSH authorized_keys entry for the dedicated Anxdevkit SSH key.
 */
export function buildAuthorizedKeysLine({ sshPublicKey, serverId, panelPublicIp = null, allowPty = true }) {
  const opts = ['restrict', 'port-forwarding'];
  if (allowPty) opts.push('pty');
  const cleanIp = String(panelPublicIp || '').trim();
  if (cleanIp && /^[0-9a-fA-F.:,/\-*]+$/.test(cleanIp)) {
    opts.push(`from="${cleanIp}"`);
  }
  opts.push('command="$HOME/.anx-devkit/bin/anx-gateway"');
  const cleanKey = String(sshPublicKey || '').trim().split(/\s+/).slice(0, 2).join(' ');
  return `${opts.join(',')} ${cleanKey} anxdevkit:${serverId}`;
}
