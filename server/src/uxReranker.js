import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { engineRegistry } from './engines/engineRegistry.js';
import { accountManager } from './accountManager.js';

const execFileAsync = util.promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RERANK_SANDBOX_DIR = path.resolve(__dirname, '../data/tmp_rerank');

const CACHE_LIMIT = 200;
const questionVerifyCache = new Map();
const mismatchRerankCache = new Map();

function putCache(map, key, value) {
  if (map.size >= CACHE_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function resolveHydrogenLowModelId() {
  const engine = engineRegistry.get('gemini');
  const models = Array.isArray(engine?.models) ? engine.models : [];
  const exactLow = models.find((m) => /hydrogen/i.test(m.id || '') && /low/i.test(m.id || ''));
  if (exactLow?.id) return exactLow.id;
  const anyHydrogen = models.find((m) => /hydrogen/i.test(m.id || '') || /hydrogen/i.test(m.name || ''));
  if (anyHydrogen?.id) return anyHydrogen.id;
  return 'gemini-4-hydrogen-low';
}

async function runHydrogenJsonClassifier(prompt, timeoutMs = 6500) {
  fs.mkdirSync(RERANK_SANDBOX_DIR, { recursive: true });
  const geminiBin =
    engineRegistry.get('gemini')?.binPath || path.join(os.homedir(), '.local', 'bin', 'agy');
  const modelId = resolveHydrogenLowModelId();
  const accountEnv = accountManager.getActiveAccountEnv('gemini') || {};

  const { stdout } = await execFileAsync(
    geminiBin,
    [
      '-p',
      prompt,
      '--model',
      modelId,
      '--disable-slash-commands',
      '--sandbox',
      '--output-format',
      'json'
    ],
    {
      cwd: RERANK_SANDBOX_DIR,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, ...accountEnv, TERM: 'dumb' }
    }
  );

  let text = '';
  try {
    const parsed = JSON.parse(stdout);
    text = String(parsed?.response ?? parsed?.result?.response ?? '').trim();
  } catch {
    text = String(stdout || '').trim();
  }

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  try {
    return JSON.parse(jsonMatch[0]);
  } catch {
    return null;
  }
}

/**
 * Stage-2 Re-ranker for borderline interactive question cards (e.g. choice-block without '?').
 * Distinguishes real choice questions from completion reports/changelogs/explanations.
 * Fails open ({ isQuestion: true }) on timeout or CLI error.
 */
export async function verifyQuestionCardRerank({ messageId, text, extractedPrompt, options = [] }) {
  const cacheKey = messageId || `${String(extractedPrompt || '').slice(0, 80)}::${options.length}`;
  if (questionVerifyCache.has(cacheKey)) {
    return { ...questionVerifyCache.get(cacheKey), cached: true };
  }

  const tailText = String(text || '').slice(-1400).trim();
  if (!tailText) return { isQuestion: false, cached: false };

  const optionsSummary = Array.isArray(options)
    ? options.slice(0, 6).map((o, i) => `${i + 1}. ${String(o).slice(0, 120)}`).join('\n')
    : '';

  const classifierPrompt =
    'Ты строгий бинарный классификатор сообщений AI-ассистента. НЕ вызывай никаких инструментов.\n' +
    'Определи, ждёт ли ассистент от пользователя ВЫБОРА одного из предложенных вариантов, или это просто отчёт о выполненной работе / объяснение / список фактов без запроса выбора.\n' +
    'Верни СТРОГО JSON вида {"isQuestion": true} или {"isQuestion": false} и больше ничего.\n\n' +
    `Текст ответа ассистента (конец сообщения):\n${tailText}\n\n` +
    `Извлечённый заголовок: ${String(extractedPrompt || '').slice(0, 200)}\n` +
    (optionsSummary ? `Извлечённые пункты:\n${optionsSummary}\n` : '');

  try {
    const parsed = await runHydrogenJsonClassifier(classifierPrompt, 6500);
    if (parsed && typeof parsed.isQuestion === 'boolean') {
      const result = { isQuestion: parsed.isQuestion };
      putCache(questionVerifyCache, cacheKey, result);
      return { ...result, cached: false };
    }
  } catch (err) {
    console.warn('[UxReranker] verifyQuestionCardRerank fallback (fail-open):', err.message);
  }

  return { isQuestion: true, cached: false };
}

/**
 * Stage-2 Re-ranker for borderline (confidence='medium') preflight project mismatch warnings.
 * Prevents false-positive "switch project?" modals when the user is genuinely talking about the current project.
 */
export async function rerankProjectMismatch({ prompt, currentProject, suggestedProject }) {
  const promptSnippet = String(prompt || '').trim().slice(0, 500);
  if (!promptSnippet || !currentProject || !suggestedProject) {
    return { belongsToSuggested: true, cached: false };
  }

  const cacheKey = `${currentProject.id}::${suggestedProject.id}::${promptSnippet.slice(0, 160)}`;
  if (mismatchRerankCache.has(cacheKey)) {
    return { ...mismatchRerankCache.get(cacheKey), cached: true };
  }

  const classifierPrompt =
    'Ты строгий классификатор принадлежности задачи проекту. НЕ вызывай никаких инструментов.\n' +
    `Текущий открытый проект: "${currentProject.name}" (id: ${currentProject.id}, описание: ${currentProject.description || 'нет'}).\n` +
    `Подозреваемый другой проект: "${suggestedProject.name}" (id: ${suggestedProject.id}, описание: ${suggestedProject.description || 'нет'}).\n` +
    `Запрос пользователя: "${promptSnippet}"\n\n` +
    'Вопрос: действительно ли этот запрос относится именно к ДРУГОМУ проекту, а НЕ к текущему?\n' +
    'Если есть сомнения или запрос применим к текущему проекту — отвечай false.\n' +
    'Верни СТРОГО JSON вида {"belongsToSuggested": true} или {"belongsToSuggested": false}.';

  try {
    const parsed = await runHydrogenJsonClassifier(classifierPrompt, 6000);
    if (parsed && typeof parsed.belongsToSuggested === 'boolean') {
      const result = { belongsToSuggested: parsed.belongsToSuggested };
      putCache(mismatchRerankCache, cacheKey, result);
      return { ...result, cached: false };
    }
  } catch (err) {
    console.warn('[UxReranker] rerankProjectMismatch fallback:', err.message);
  }

  return { belongsToSuggested: true, cached: false };
}
