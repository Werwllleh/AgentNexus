import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './envLoader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const ENV_FILE_PATH = path.join(PROJECT_ROOT, '.env');
const FALLBACK_KEY_FILE = path.join(PROJECT_ROOT, '.secrets.vault.key');

export const CURRENT_KEY_VERSION = 1;

let cachedMasterKey = null;
let cachedKeySource = null;

function deriveKekFromSeed(seed) {
  const clean = String(seed || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return Buffer.from(clean, 'hex');
  }
  return crypto.scryptSync(clean, 'agentnexus-vault-kek-v1', 32, { N: 16384, r: 8, p: 1 });
}

function persistKeyToEnvOrFallback(hexKey) {
  // Primary: store in project root .env (chmod 600, gitignored, outside server/data/)
  try {
    let existing = '';
    if (fs.existsSync(ENV_FILE_PATH)) {
      existing = fs.readFileSync(ENV_FILE_PATH, 'utf-8');
    }
    if (!/^\s*SERVER_VAULT_MASTER_KEY\s*=/m.test(existing)) {
      const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
      const line = `${prefix}# Auto-generated 256-bit vault master key (keep secret, outside server/data/)\nSERVER_VAULT_MASTER_KEY=${hexKey}\n`;
      fs.appendFileSync(ENV_FILE_PATH, line, { mode: 0o600 });
      try {
        fs.chmodSync(ENV_FILE_PATH, 0o600);
      } catch {}
      process.env.SERVER_VAULT_MASTER_KEY = hexKey;
      return 'env_file';
    }
  } catch (err) {
    console.warn('[Vault] Could not persist master key to .env, using fallback key file:', err.message);
  }

  // Fallback: dedicated 0600 file in project root (outside server/data/, gitignored via .secrets*)
  fs.writeFileSync(FALLBACK_KEY_FILE, hexKey + '\n', { mode: 0o600 });
  try {
    fs.chmodSync(FALLBACK_KEY_FILE, 0o600);
  } catch {}
  return 'fallback_file';
}

export function getVaultMasterKey() {
  if (cachedMasterKey) return cachedMasterKey;

  const envKey = process.env.SERVER_VAULT_MASTER_KEY;
  if (envKey && String(envKey).trim().length >= 32) {
    cachedMasterKey = deriveKekFromSeed(envKey);
    cachedKeySource = 'env';
    return cachedMasterKey;
  }

  const keyPathEnv = process.env.SERVER_VAULT_KEY_PATH;
  if (keyPathEnv && fs.existsSync(keyPathEnv)) {
    const raw = fs.readFileSync(keyPathEnv, 'utf-8').trim();
    if (raw.length >= 32) {
      cachedMasterKey = deriveKekFromSeed(raw);
      cachedKeySource = 'key_path';
      return cachedMasterKey;
    }
  }

  if (fs.existsSync(FALLBACK_KEY_FILE)) {
    const raw = fs.readFileSync(FALLBACK_KEY_FILE, 'utf-8').trim();
    if (raw.length >= 32) {
      try {
        fs.chmodSync(FALLBACK_KEY_FILE, 0o600);
      } catch {}
      cachedMasterKey = deriveKekFromSeed(raw);
      cachedKeySource = 'fallback_file';
      return cachedMasterKey;
    }
  }

  const generatedHex = crypto.randomBytes(32).toString('hex');
  cachedKeySource = persistKeyToEnvOrFallback(generatedHex);
  cachedMasterKey = Buffer.from(generatedHex, 'hex');
  console.log(`[Vault] Initialized 256-bit vault master key (source=${cachedKeySource}, outside server/data/)`);
  return cachedMasterKey;
}

export function getVaultStatus() {
  getVaultMasterKey();
  return {
    ready: true,
    keyVersion: CURRENT_KEY_VERSION,
    keySource: cachedKeySource
  };
}

function getPreviousMasterKeys() {
  const raw = process.env.SERVER_VAULT_PREVIOUS_KEYS || '';
  if (!raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 32)
    .map((s) => deriveKekFromSeed(s));
}

function deriveRecordKey(masterKey, saltBuf, aadStr) {
  return Buffer.from(
    crypto.hkdfSync('sha256', masterKey, saltBuf, Buffer.from(aadStr, 'utf8'), 32)
  );
}

/**
 * Encrypts a secret buffer or UTF-8 string using Envelope HKDF-SHA256 + AES-256-GCM + AAD.
 * AAD cryptographically binds the ciphertext to (serverId, secretType, keyVersion).
 */
export function encryptVaultSecret(plaintext, { serverId, secretType, keyVersion = CURRENT_KEY_VERSION }) {
  if (plaintext === null || plaintext === undefined) {
    throw new Error('Vault plaintext is required');
  }
  if (!serverId || !secretType) {
    throw new Error('Vault AAD requires serverId and secretType');
  }

  const plainBuf = Buffer.isBuffer(plaintext) ? Buffer.from(plaintext) : Buffer.from(String(plaintext), 'utf8');
  if (plainBuf.length === 0) {
    throw new Error('Vault plaintext cannot be empty');
  }

  const masterKey = getVaultMasterKey();
  const saltBuf = crypto.randomBytes(32);
  const ivBuf = crypto.randomBytes(12);
  const aadStr = `${serverId}|${secretType}|v${keyVersion}`;
  const aadBuf = Buffer.from(aadStr, 'utf8');
  const dek = deriveRecordKey(masterKey, saltBuf, aadStr);

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', dek, ivBuf);
    cipher.setAAD(aadBuf);
    const encrypted = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      keyVersion,
      saltHex: saltBuf.toString('hex'),
      ivHex: ivBuf.toString('hex'),
      tagHex: tag.toString('hex'),
      ciphertextHex: encrypted.toString('hex')
    };
  } finally {
    dek.fill(0);
    plainBuf.fill(0);
  }
}

function tryDecryptWithMasterKey(masterKey, record, aadStr) {
  const saltBuf = Buffer.from(record.saltHex || record.salt_hex, 'hex');
  const ivBuf = Buffer.from(record.ivHex || record.iv_hex, 'hex');
  const tagBuf = Buffer.from(record.tagHex || record.tag_hex, 'hex');
  const cipherBuf = Buffer.from(record.ciphertextHex || record.ciphertext_hex, 'hex');
  const aadBuf = Buffer.from(aadStr, 'utf8');

  const dek = deriveRecordKey(masterKey, saltBuf, aadStr);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', dek, ivBuf);
    decipher.setAAD(aadBuf);
    decipher.setAuthTag(tagBuf);
    return Buffer.concat([decipher.update(cipherBuf), decipher.final()]);
  } finally {
    dek.fill(0);
  }
}

/**
 * Decrypts a vault secret into a raw Buffer (caller should call buf.fill(0) after use).
 */
export function decryptVaultSecretBuffer(record, { serverId, secretType }) {
  if (!record) return null;
  if (!serverId || !secretType) {
    throw new Error('Vault AAD requires serverId and secretType');
  }
  const keyVersion = Number(record.keyVersion ?? record.key_version ?? CURRENT_KEY_VERSION);
  const aadStr = `${serverId}|${secretType}|v${keyVersion}`;

  const candidates = [getVaultMasterKey(), ...getPreviousMasterKeys()];
  for (const candidateKey of candidates) {
    try {
      return tryDecryptWithMasterKey(candidateKey, record, aadStr);
    } catch {
      // try next key candidate
    }
  }
  throw new Error('Vault decryption failed (invalid key, corrupted ciphertext, or AAD mismatch)');
}

/**
 * Decrypts a vault secret into a UTF-8 string.
 */
export function decryptVaultSecret(record, ctx) {
  const buf = decryptVaultSecretBuffer(record, ctx);
  if (!buf) return null;
  try {
    return buf.toString('utf8');
  } finally {
    buf.fill(0);
  }
}

/**
 * Generates an Ed25519 keypair for cryptographically signing Anxdevkit RPC commands.
 * Private key stays encrypted in Server A vault; only publicKeyPem is deployed to Server B.
 */
export function generateControlKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const pubDer = crypto.createPublicKey(publicKey).export({ type: 'spki', format: 'der' });
  const fingerprint = `SHA256:${crypto.createHash('sha256').update(pubDer).digest('base64').replace(/=+$/, '')}`;
  return { publicKeyPem: publicKey, privateKeyPem: privateKey, fingerprint };
}

/**
 * Deterministic canonical JSON serialization for Ed25519 signing.
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
    .join(',')}}`;
}

/**
 * Signs an Anxdevkit RPC envelope with Server A's private Ed25519 key.
 */
export function signRpcEnvelope(payload, privateKeyPem) {
  const data = canonicalJson(payload);
  const sig = crypto.sign(null, Buffer.from(data, 'utf8'), privateKeyPem);
  return sig.toString('base64');
}

/**
 * Verifies an Anxdevkit RPC envelope signature with Server A's public Ed25519 key.
 */
export function verifyRpcEnvelope(payload, signatureBase64, publicKeyPem) {
  try {
    const data = canonicalJson(payload);
    const sig = Buffer.from(String(signatureBase64 || ''), 'base64');
    return crypto.verify(null, Buffer.from(data, 'utf8'), publicKeyPem, sig);
  } catch {
    return false;
  }
}

/**
 * Computes OpenSSH-style SHA256 fingerprint for a raw host public key Buffer.
 */
export function computeSshKeyFingerprint(keyBuffer) {
  const buf = Buffer.isBuffer(keyBuffer) ? keyBuffer : Buffer.from(String(keyBuffer), 'base64');
  return `SHA256:${crypto.createHash('sha256').update(buf).digest('base64').replace(/=+$/, '')}`;
}

/**
 * Testing helper: resets in-memory cached master key (not used in production).
 */
export function _resetVaultCacheForTest() {
  if (cachedMasterKey) {
    cachedMasterKey.fill(0);
  }
  cachedMasterKey = null;
  cachedKeySource = null;
}
