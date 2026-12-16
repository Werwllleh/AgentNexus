import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import util from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { engineRegistry } from './engines/engineRegistry.js';
import { accountManager } from './accountManager.js';

const execFileAsync = util.promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const VOICE_TMP_DIR = path.resolve(__dirname, '../data/tmp_voice');

const MIME_TO_EXT = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

function resolveExtension(mimeType) {
  const base = String(mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
  return MIME_TO_EXT[base] || 'webm';
}

function resolveHydrogenModelId() {
  const engine = engineRegistry.get('gemini');
  const models = Array.isArray(engine?.models) ? engine.models : [];
  const exactLow = models.find((m) => /hydrogen/i.test(m.id || '') && /low/i.test(m.id || ''));
  if (exactLow?.id) return exactLow.id;
  const anyHydrogen = models.find((m) => /hydrogen/i.test(m.id || '') || /hydrogen/i.test(m.name || ''));
  if (anyHydrogen?.id) return anyHydrogen.id;
  return 'gemini-4-hydrogen-low';
}

/**
 * Transcribes a short voice recording using Gemini Hydrogen (Low) via `agy`.
 * Always cleans up the temporary audio file in `finally`.
 */
export async function transcribeVoiceAudio({ audioBase64, mimeType = 'audio/webm' }) {
  const rawStr = String(audioBase64 || '').trim();
  const cleanBase64 = rawStr.startsWith('data:')
    ? rawStr.slice(rawStr.indexOf(',') + 1).trim()
    : rawStr;
  if (!cleanBase64) {
    throw new Error('Пустая аудиозапись');
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length < 32) {
    throw new Error('Запись слишком короткая');
  }
  if (buffer.length > 15 * 1024 * 1024) {
    throw new Error('Аудиозапись превышает лимит 15 MB');
  }

  fs.mkdirSync(VOICE_TMP_DIR, { recursive: true });
  const ext = resolveExtension(mimeType);
  const filename = `voice_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const filePath = path.join(VOICE_TMP_DIR, filename);

  fs.writeFileSync(filePath, buffer);

  try {
    const geminiBin =
      engineRegistry.get('gemini')?.binPath || path.join(os.homedir(), '.local', 'bin', 'agy');
    const modelId = resolveHydrogenModelId();
    const accountEnv = accountManager.getActiveAccountEnv('gemini') || {};

    const prompt =
      `Обязательно прочитай аудиофайл ${filePath} с помощью read_file и сделай точную расшифровку услышанной речи.\n` +
      'Строгие правила:\n' +
      '1. Расшифровывай ТОЛЬКО реально произнесённые слова. Ничего не выдумывай и не додумывай от себя.\n' +
      '2. Сохрани точный смысл, IT-термины, названия файлов/команд и естественную пунктуацию; убери слова-паразиты.\n' +
      '3. Верни ТОЛЬКО готовый текст расшифровки — без кавычек, без заголовков вроде «Расшифровка:» и без комментариев.\n' +
      '4. Если в файле тишина, шум или нет отчётливой человеческой речи — верни строго: [SILENCE]';

    const { stdout } = await execFileAsync(
      geminiBin,
      [
        '-p',
        prompt,
        '--model',
        modelId,
        '--disable-slash-commands',
        '--output-format',
        'json',
      ],
      {
        cwd: VOICE_TMP_DIR,
        timeout: 45000,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, ...accountEnv, TERM: 'dumb' },
      }
    );

    let text = '';
    try {
      const parsed = JSON.parse(stdout);
      text = String(parsed?.response || parsed?.result?.response || '').trim();
    } catch {
      text = String(stdout || '').trim();
    }

    text = text
      .replace(/^```[\w-]*\n?|\n?```$/g, '')
      .replace(/^(?:Расшифровка|Транскрипция|Текст)\s*:\s*/i, '')
      .trim();

    if (!text || text === '[SILENCE]') {
      return { text: '', model: modelId };
    }

    return { text, model: modelId };
  } finally {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // ignore cleanup error
    }
  }
}
