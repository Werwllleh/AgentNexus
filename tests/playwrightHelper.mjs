import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Ensure persistent server-level browser directory is used by default (survives ~/.cache cleanups)
const DEFAULT_BROWSERS_DIR = path.join(os.homedir(), '.playwright-browsers');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(DEFAULT_BROWSERS_DIR)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = DEFAULT_BROWSERS_DIR;
}

function loadPlaywright() {
  // 1. Standard Node resolution (local node_modules or NODE_PATH)
  try {
    return require('playwright');
  } catch {}

  // 2. Global npm root (server-level Playwright installation)
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], {
      encoding: 'utf-8',
      timeout: 5000
    }).trim();
    const candidate = path.join(globalRoot, 'playwright');
    if (fs.existsSync(candidate)) {
      return require(candidate);
    }
  } catch {}

  throw new Error(
    'Playwright not found. Install globally with: npm install -g playwright && PLAYWRIGHT_BROWSERS_PATH=~/.playwright-browsers "$(npm prefix -g)/bin/playwright" install chromium-headless-shell'
  );
}

const pw = loadPlaywright();
export const { chromium } = pw;

export function findChromiumExecutable() {
  const dirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    DEFAULT_BROWSERS_DIR,
    path.join(os.homedir(), '.cache', 'ms-playwright')
  ].filter(Boolean);

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir).sort().reverse();
      for (const entry of entries) {
        if (!entry.startsWith('chromium')) continue;
        const candidates = [
          path.join(dir, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(dir, entry, 'chrome-linux', 'chrome'),
          path.join(dir, entry, 'chrome-linux64', 'chrome')
        ];
        for (const c of candidates) {
          if (fs.existsSync(c)) return c;
        }
      }
    } catch {}
  }
  return undefined;
}

export async function launchChromium(options = {}) {
  const executablePath = options.executablePath || findChromiumExecutable();
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    ...options
  });
}
