import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ENV_FILE_PATH = path.resolve(__dirname, '../../.env');

let loaded = false;

/**
 * Safely loads key=value pairs from project root .env into process.env
 * without overwriting variables already set in the environment.
 */
export function loadEnvFile(force = false) {
  if (loaded && !force) return;
  loaded = true;
  if (!fs.existsSync(ENV_FILE_PATH)) return;

  try {
    const raw = fs.readFileSync(ENV_FILE_PATH, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (force || process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.error('[EnvLoader] Failed to parse .env:', err.message);
  }
}

loadEnvFile();
