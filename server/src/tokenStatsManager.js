import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbRepo } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ACCOUNTS_ROOT = path.resolve(__dirname, '../data/accounts');

// In-memory mtime cache so repeated incremental syncs are sub-millisecond
const fileMtimeCache = new Map();
let lastAutoSyncAt = 0;

export function formatModelLabel(modelId) {
  if (!modelId) return 'Unknown';
  const raw = String(modelId).trim();
  const knownEffortMatch = raw.match(/^(.*?)-(low|medium|high|xhigh|max|minimal|tiered)$/i);
  let base = raw;
  let effort = null;
  if (knownEffortMatch) {
    base = knownEffortMatch[1];
    effort = knownEffortMatch[2];
  }

  // Strip common vendor prefixes for compact display while keeping clarity
  let shortBase = base
    .replace(/^gemini-4-/i, '')
    .replace(/^gemini-3\.8-/i, '3.8 ')
    .replace(/^gemini-/i, 'Gemini ')
    .replace(/^claude-/i, 'Claude ')
    .replace(/-/g, ' ')
    .trim();

  shortBase = shortBase
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');

  if (effort) {
    const effortCap = effort.toLowerCase() === 'xhigh'
      ? 'XHigh'
      : effort[0].toUpperCase() + effort.slice(1).toLowerCase();
    return `${shortBase} (${effortCap})`;
  }
  return shortBase || raw;
}

export function buildModeLabel(modeKey, isOrchestrator, modelsObj) {
  if (!isOrchestrator) {
    const clean = String(modeKey || '').replace(/^orch:/, '');
    return formatModelLabel(clean);
  }
  const modelIds = modelsObj && typeof modelsObj === 'object'
    ? Object.keys(modelsObj)
    : String(modeKey || '').replace(/^orch:/, '').split('+').filter(Boolean);
  if (modelIds.length === 0) return 'Оркестратор';
  // Put planner-like (neon/high/pro) first for readability
  const sorted = [...modelIds].sort((a, b) => {
    const score = (id) => (/neon|carbon|opus|pro/i.test(id) ? 0 : 1);
    return score(a) - score(b) || a.localeCompare(b);
  });
  return `Оркестратор: ${sorted.map(formatModelLabel).join(' + ')}`;
}

function parseIsoTimestamp(val, fallbackMs) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}

/**
 * Parses an agy transcript.jsonl file into per-user-turn token aggregates.
 */
export function parseAgyTranscriptTurns(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return [];
  }
  const fallbackMs = stat.mtimeMs || Date.now();

  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return [];
  }

  const lines = raw.split('\n');
  const turns = [];
  let current = null;

  const finalizeTurn = (t) => {
    if (!t || t.stepsCount <= 0) return;
    const modelKeys = Object.keys(t.models);
    const isOrchestrator = modelKeys.length >= 2;
    const sortedKeys = [...modelKeys].sort();
    const modeKey = isOrchestrator ? `orch:${sortedKeys.join('+')}` : sortedKeys[0];

    // Primary model: planner/first model or highest step count
    let primaryModel = sortedKeys[0] || null;
    if (t.firstModel) {
      primaryModel = t.firstModel;
    }

    turns.push({
      turnIndex: turns.length,
      modeKey,
      isOrchestrator,
      primaryModel,
      models: t.models,
      stepsCount: t.stepsCount,
      toolCallsCount: t.toolCallsCount,
      inputTokens: t.inputTokens,
      cacheReadTokens: t.cacheReadTokens,
      cacheCreateTokens: t.cacheCreateTokens,
      outputTokens: t.outputTokens,
      createdAt: t.lastTs || t.firstTs || fallbackMs
    });
  };

  for (const line of lines) {
    if (!line || !line.trim()) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }

    if (ev.source === 'USER' || ev.type === 'USER_INPUT') {
      if (current && current.stepsCount > 0) {
        finalizeTurn(current);
      }
      const ts = parseIsoTimestamp(ev.created_at, fallbackMs);
      current = {
        firstTs: ts,
        lastTs: ts,
        firstModel: null,
        models: {},
        stepsCount: 0,
        toolCallsCount: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheCreateTokens: 0,
        outputTokens: 0
      };
      continue;
    }

    const model = typeof ev.model === 'string' && ev.model.trim() ? ev.model.trim() : null;
    const inp = Number(ev.input_tokens) || 0;
    const cacheRead = Number(ev.cache_read_tokens) || 0;
    const cacheCreate = Number(ev.cache_creation_input_tokens) || 0;
    const out = Number(ev.output_tokens) || 0;

    if (model && (inp > 0 || cacheRead > 0 || cacheCreate > 0 || out > 0)) {
      const ts = parseIsoTimestamp(ev.created_at, fallbackMs);
      if (!current) {
        current = {
          firstTs: ts,
          lastTs: ts,
          firstModel: null,
          models: {},
          stepsCount: 0,
          toolCallsCount: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheCreateTokens: 0,
          outputTokens: 0
        };
      }
      if (!current.firstModel) current.firstModel = model;
      current.lastTs = ts;
      current.stepsCount += 1;
      current.toolCallsCount += Array.isArray(ev.tool_calls) ? ev.tool_calls.length : 0;
      current.inputTokens += inp;
      current.cacheReadTokens += cacheRead;
      current.cacheCreateTokens += cacheCreate;
      current.outputTokens += out;

      if (!current.models[model]) {
        current.models[model] = {
          steps: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheCreateTokens: 0,
          outputTokens: 0
        };
      }
      current.models[model].steps += 1;
      current.models[model].inputTokens += inp;
      current.models[model].cacheReadTokens += cacheRead;
      current.models[model].cacheCreateTokens += cacheCreate;
      current.models[model].outputTokens += out;
    }
  }

  if (current && current.stepsCount > 0) {
    finalizeTurn(current);
  }

  return turns;
}

export function buildMessageTokenUsage(turn) {
  if (!turn) return null;
  const models = {};
  if (turn.models && typeof turn.models === 'object') {
    for (const [m, stats] of Object.entries(turn.models)) {
      models[m] = {
        label: formatModelLabel(m),
        steps: stats.steps || 0,
        inputTokens: stats.inputTokens || 0,
        cacheReadTokens: stats.cacheReadTokens || 0,
        outputTokens: stats.outputTokens || 0
      };
    }
  }
  return {
    inputTokens: Math.round(turn.inputTokens || 0),
    cacheReadTokens: Math.round(turn.cacheReadTokens || 0),
    cacheCreateTokens: Math.round(turn.cacheCreateTokens || 0),
    outputTokens: Math.round(turn.outputTokens || 0),
    stepsCount: Math.round(turn.stepsCount || 0),
    isOrchestrator: Boolean(turn.isOrchestrator),
    models
  };
}

function collectTranscriptFiles() {
  const results = [];
  const seenAgy = new Set();

  const scanBrainDir = (brainRoot) => {
    if (!brainRoot || !fs.existsSync(brainRoot)) return;
    let entries;
    try {
      entries = fs.readdirSync(brainRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const agyId = entry.name;
      const transcriptPath = path.join(brainRoot, agyId, '.system_generated', 'logs', 'transcript.jsonl');
      if (fs.existsSync(transcriptPath)) {
        const key = `${agyId}:${transcriptPath}`;
        if (!seenAgy.has(key)) {
          seenAgy.add(key);
          results.push({ agyId, transcriptPath });
        }
      }
    }
  };

  // 1. Default user agy brain directory
  scanBrainDir(path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'));

  // 2. Multi-account isolated profile directories (read-only transcript scan)
  if (fs.existsSync(ACCOUNTS_ROOT)) {
    try {
      const accountDirs = fs.readdirSync(ACCOUNTS_ROOT, { withFileTypes: true });
      for (const acc of accountDirs) {
        if (!acc.isDirectory()) continue;
        scanBrainDir(path.join(ACCOUNTS_ROOT, acc.name, '.gemini', 'antigravity-cli', 'brain'));
      }
    } catch {
      // ignore
    }
  }

  return results;
}

function findTranscriptPathForAgyId(agyId, accountProfileDir = null) {
  if (!agyId) return null;
  const candidates = [];
  if (accountProfileDir) {
    candidates.push(path.join(accountProfileDir, '.gemini', 'antigravity-cli', 'brain', agyId, '.system_generated', 'logs', 'transcript.jsonl'));
  }
  candidates.push(path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', agyId, '.system_generated', 'logs', 'transcript.jsonl'));
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  // Fallback: check account directories
  if (fs.existsSync(ACCOUNTS_ROOT)) {
    try {
      for (const acc of fs.readdirSync(ACCOUNTS_ROOT, { withFileTypes: true })) {
        if (!acc.isDirectory()) continue;
        const p = path.join(ACCOUNTS_ROOT, acc.name, '.gemini', 'antigravity-cli', 'brain', agyId, '.system_generated', 'logs', 'transcript.jsonl');
        if (fs.existsSync(p)) return p;
      }
    } catch {}
  }
  return null;
}

/**
 * Incrementally imports/syncs all agy transcript.jsonl files into token_usage_turns
 * and backfills messages.token_usage for matching AgentNexus conversations.
 */
export function syncAgyTranscripts({ force = false } = {}) {
  const now = Date.now();
  if (!force && lastAutoSyncAt > 0 && now - lastAutoSyncAt < 3000) {
    return { scannedFiles: 0, updatedFiles: 0, importedTurns: 0, updatedMessages: 0, cached: true };
  }
  lastAutoSyncAt = now;

  if (force) {
    fileMtimeCache.clear();
  }

  const files = collectTranscriptFiles();
  const convRows = dbRepo.getConversationsAgyMap();
  const agyToConv = new Map();
  for (const c of convRows) {
    if (c.agy_id) agyToConv.set(c.agy_id, c);
  }

  let updatedFiles = 0;
  let importedTurns = 0;
  let updatedMessages = 0;

  for (const { agyId, transcriptPath } of files) {
    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(transcriptPath).mtimeMs;
    } catch {
      continue;
    }

    if (!force && fileMtimeCache.get(transcriptPath) === mtimeMs) {
      continue;
    }

    const turns = parseAgyTranscriptTurns(transcriptPath);
    fileMtimeCache.set(transcriptPath, mtimeMs);
    if (!turns.length) continue;

    updatedFiles += 1;
    const conv = agyToConv.get(agyId) || null;
    const assistantMessages = conv ? dbRepo.getAssistantMessagesForConversation(conv.id) : [];

    // Align turns with assistant messages by closest timestamp (or order when lengths match)
    const msgUsed = new Set();
    const matchMessageForTurn = (turn, idx) => {
      if (!assistantMessages.length) return null;
      if (assistantMessages.length === turns.length && assistantMessages[idx]) {
        return assistantMessages[idx];
      }
      // Match by nearest timestamp within 5 minutes
      let best = null;
      let bestDiff = 5 * 60 * 1000;
      for (const m of assistantMessages) {
        if (msgUsed.has(m.id)) continue;
        const diff = Math.abs((m.created_at || 0) - (turn.createdAt || 0));
        if (diff < bestDiff) {
          bestDiff = diff;
          best = m;
        }
      }
      if (best) msgUsed.add(best.id);
      return best;
    };

    for (let i = 0; i < turns.length; i += 1) {
      const t = turns[i];
      const matchedMsg = matchMessageForTurn(t, i);
      const turnId = `agy:${agyId}:turn:${t.turnIndex}`;

      dbRepo.upsertTokenUsageTurn({
        id: turnId,
        source: conv ? 'live' : 'agy_import',
        agyId,
        conversationId: conv?.id || null,
        messageId: matchedMsg?.id || null,
        projectId: conv?.project_id || null,
        userId: conv?.owner_user_id || 'superadmin',
        engine: conv?.engine || 'gemini',
        modeKey: t.modeKey,
        isOrchestrator: t.isOrchestrator,
        primaryModel: t.primaryModel,
        models: t.models,
        stepsCount: t.stepsCount,
        toolCallsCount: t.toolCallsCount,
        inputTokens: t.inputTokens,
        cacheReadTokens: t.cacheReadTokens,
        cacheCreateTokens: t.cacheCreateTokens,
        outputTokens: t.outputTokens,
        createdAt: t.createdAt
      });
      importedTurns += 1;

      if (matchedMsg && (!matchedMsg.token_usage || force)) {
        const msgUsage = buildMessageTokenUsage(t);
        dbRepo.setMessageTokenUsage(matchedMsg.id, msgUsage);
        updatedMessages += 1;
      }
    }
  }

  return {
    scannedFiles: files.length,
    updatedFiles,
    importedTurns,
    updatedMessages,
    cached: false
  };
}

/**
 * Syncs the latest completed turn of an active Gemini/agy conversation right after completion.
 * Returns the compact MessageTokenUsage object to attach to the assistant message & WS `done` event.
 */
export function syncLatestAgyTurnForMessage({
  agyId,
  conversationId,
  messageId,
  projectId,
  userId = 'superadmin',
  accountProfileDir = null
}) {
  if (!agyId) return null;
  const transcriptPath = findTranscriptPathForAgyId(agyId, accountProfileDir);
  if (!transcriptPath) return null;

  const turns = parseAgyTranscriptTurns(transcriptPath);
  if (!turns.length) return null;

  try {
    fileMtimeCache.set(transcriptPath, fs.statSync(transcriptPath).mtimeMs);
  } catch {}

  const latest = turns[turns.length - 1];
  const turnId = `agy:${agyId}:turn:${latest.turnIndex}`;

  dbRepo.upsertTokenUsageTurn({
    id: turnId,
    source: 'live',
    agyId,
    conversationId: conversationId || null,
    messageId: messageId || null,
    projectId: projectId || null,
    userId: userId || 'superadmin',
    engine: 'gemini',
    modeKey: latest.modeKey,
    isOrchestrator: latest.isOrchestrator,
    primaryModel: latest.primaryModel,
    models: latest.models,
    stepsCount: latest.stepsCount,
    toolCallsCount: latest.toolCallsCount,
    inputTokens: latest.inputTokens,
    cacheReadTokens: latest.cacheReadTokens,
    cacheCreateTokens: latest.cacheCreateTokens,
    outputTokens: latest.outputTokens,
    createdAt: latest.createdAt
  });

  const msgUsage = buildMessageTokenUsage(latest);
  if (messageId && msgUsage) {
    dbRepo.setMessageTokenUsage(messageId, msgUsage);
  }
  return msgUsage;
}

/**
 * Records token usage for non-Gemini engines (Claude Code, OpenAI) or fallback when transcript is unavailable.
 */
export function recordDirectTurnTokenUsage({
  conversationId,
  messageId,
  projectId,
  userId = 'superadmin',
  engine = 'claude',
  model = 'unknown',
  stepsCount = 1,
  toolCallsCount = 0,
  inputTokens = 0,
  cacheReadTokens = 0,
  cacheCreateTokens = 0,
  outputTokens = 0
}) {
  const total = (Number(inputTokens) || 0) + (Number(cacheReadTokens) || 0) + (Number(cacheCreateTokens) || 0) + (Number(outputTokens) || 0);
  if (total <= 0) return null;

  const cleanModel = String(model || engine || 'unknown').trim();
  const models = {
    [cleanModel]: {
      steps: Math.max(1, Math.round(stepsCount || 1)),
      inputTokens: Math.round(inputTokens || 0),
      cacheReadTokens: Math.round(cacheReadTokens || 0),
      cacheCreateTokens: Math.round(cacheCreateTokens || 0),
      outputTokens: Math.round(outputTokens || 0)
    }
  };

  const turnObj = {
    modeKey: cleanModel,
    isOrchestrator: false,
    primaryModel: cleanModel,
    models,
    stepsCount: Math.max(1, Math.round(stepsCount || 1)),
    toolCallsCount: Math.max(0, Math.round(toolCallsCount || 0)),
    inputTokens: Math.round(inputTokens || 0),
    cacheReadTokens: Math.round(cacheReadTokens || 0),
    cacheCreateTokens: Math.round(cacheCreateTokens || 0),
    outputTokens: Math.round(outputTokens || 0),
    createdAt: Date.now()
  };

  dbRepo.upsertTokenUsageTurn({
    id: messageId ? `msg:${messageId}` : `live:${conversationId || 'unknown'}:${Date.now()}`,
    source: 'live',
    conversationId,
    messageId,
    projectId,
    userId,
    engine,
    ...turnObj
  });

  const msgUsage = buildMessageTokenUsage(turnObj);
  if (messageId && msgUsage) {
    dbRepo.setMessageTokenUsage(messageId, msgUsage);
  }
  return msgUsage;
}

function calcCacheHitRate(inputTokens, cacheReadTokens) {
  const denom = (Number(inputTokens) || 0) + (Number(cacheReadTokens) || 0);
  if (denom <= 0) return 0;
  return Math.round((cacheReadTokens / denom) * 1000) / 10;
}

/**
 * Computes rich token analytics for Admin Panel (summary, mode comparison, per-model, per-project, daily).
 */
export function getTokenAnalytics({ sinceTimestamp = 0 } = {}) {
  const rows = dbRepo.getTokenUsageTurns(sinceTimestamp);

  const summary = {
    totalTurns: rows.length,
    workTurns: 0,
    totalSteps: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheCreateTokens: 0,
    outputTokens: 0,
    cacheHitRate: 0
  };

  const modelMap = new Map();
  const modeWorkMap = new Map();
  const projectMap = new Map();
  const dayMap = new Map();

  for (const row of rows) {
    const steps = Number(row.steps_count) || 0;
    const inp = Number(row.input_tokens) || 0;
    const cache = Number(row.cache_read_tokens) || 0;
    const cacheCreate = Number(row.cache_create_tokens) || 0;
    const out = Number(row.output_tokens) || 0;

    summary.totalSteps += steps;
    summary.inputTokens += inp;
    summary.cacheReadTokens += cache;
    summary.cacheCreateTokens += cacheCreate;
    summary.outputTokens += out;

    let modelsObj = null;
    if (row.models_json) {
      try {
        modelsObj = JSON.parse(row.models_json);
      } catch {
        modelsObj = null;
      }
    }

    // 1. Per-model aggregation (accurate even inside orchestrator turns)
    if (modelsObj && typeof modelsObj === 'object' && Object.keys(modelsObj).length > 0) {
      for (const [mId, ms] of Object.entries(modelsObj)) {
        if (!modelMap.has(mId)) {
          modelMap.set(mId, {
            model: mId,
            label: formatModelLabel(mId),
            turns: 0,
            steps: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0
          });
        }
        const entry = modelMap.get(mId);
        entry.turns += 1;
        entry.steps += Number(ms.steps) || 0;
        entry.inputTokens += Number(ms.inputTokens) || 0;
        entry.cacheReadTokens += Number(ms.cacheReadTokens) || 0;
        entry.outputTokens += Number(ms.outputTokens) || 0;
      }
    } else if (row.primary_model) {
      const mId = row.primary_model;
      if (!modelMap.has(mId)) {
        modelMap.set(mId, {
          model: mId,
          label: formatModelLabel(mId),
          turns: 0,
          steps: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0
        });
      }
      const entry = modelMap.get(mId);
      entry.turns += 1;
      entry.steps += steps;
      entry.inputTokens += inp;
      entry.cacheReadTokens += cache;
      entry.outputTokens += out;
    }

    // 2. Mode comparison (work turns >= 3 LLM steps for apples-to-apples efficiency comparison)
    if (steps >= 3) {
      summary.workTurns += 1;
      const modeKey = row.mode_key || row.primary_model || 'unknown';
      const isOrch = Boolean(row.is_orchestrator);
      if (!modeWorkMap.has(modeKey)) {
        modeWorkMap.set(modeKey, {
          modeKey,
          label: buildModeLabel(modeKey, isOrch, modelsObj),
          isOrchestrator: isOrch,
          turns: 0,
          steps: 0,
          toolCalls: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          subModels: new Map()
        });
      }
      const mEntry = modeWorkMap.get(modeKey);
      mEntry.turns += 1;
      mEntry.steps += steps;
      mEntry.toolCalls += Number(row.tool_calls_count) || 0;
      mEntry.inputTokens += inp;
      mEntry.cacheReadTokens += cache;
      mEntry.outputTokens += out;

      if (isOrch && modelsObj && typeof modelsObj === 'object') {
        for (const [subId, sm] of Object.entries(modelsObj)) {
          if (!mEntry.subModels.has(subId)) {
            mEntry.subModels.set(subId, {
              model: subId,
              label: formatModelLabel(subId),
              steps: 0,
              inputTokens: 0,
              cacheReadTokens: 0,
              outputTokens: 0
            });
          }
          const sub = mEntry.subModels.get(subId);
          sub.steps += Number(sm.steps) || 0;
          sub.inputTokens += Number(sm.inputTokens) || 0;
          sub.cacheReadTokens += Number(sm.cacheReadTokens) || 0;
          sub.outputTokens += Number(sm.outputTokens) || 0;
        }
      }
    }

    // 3. Per-project aggregation
    const projId = row.project_id || 'cli-external';
    if (!projectMap.has(projId)) {
      projectMap.set(projId, {
        projectId: projId,
        turns: 0,
        steps: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0
      });
    }
    const pEntry = projectMap.get(projId);
    pEntry.turns += 1;
    pEntry.steps += steps;
    pEntry.inputTokens += inp;
    pEntry.cacheReadTokens += cache;
    pEntry.outputTokens += out;

    // 4. Daily timeline
    const d = new Date(row.created_at || Date.now());
    const dateKey = d.toISOString().slice(0, 10);
    if (!dayMap.has(dateKey)) {
      dayMap.set(dateKey, {
        date: dateKey,
        turns: 0,
        steps: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0
      });
    }
    const dEntry = dayMap.get(dateKey);
    dEntry.turns += 1;
    dEntry.steps += steps;
    dEntry.inputTokens += inp;
    dEntry.cacheReadTokens += cache;
    dEntry.outputTokens += out;
  }

  summary.cacheHitRate = calcCacheHitRate(summary.inputTokens, summary.cacheReadTokens);

  const byModel = Array.from(modelMap.values())
    .map((m) => ({
      ...m,
      nonCachedTokens: m.inputTokens + m.outputTokens,
      cacheHitRate: calcCacheHitRate(m.inputTokens, m.cacheReadTokens)
    }))
    .sort((a, b) => b.nonCachedTokens - a.nonCachedTokens);

  const modeComparison = Array.from(modeWorkMap.values())
    .map((m) => {
      const safeSteps = Math.max(m.steps, 1);
      const safeTurns = Math.max(m.turns, 1);
      const inputPer10Steps = Math.round((m.inputTokens / safeSteps) * 10);
      const cachePer10Steps = Math.round((m.cacheReadTokens / safeSteps) * 10);
      const outputPer10Steps = Math.round((m.outputTokens / safeSteps) * 10);
      const modelBreakdown = Array.from(m.subModels.values())
        .map((s) => ({
          model: s.model,
          label: s.label,
          stepsPer10: Math.round((s.steps / safeSteps) * 100) / 10,
          inputPer10: Math.round((s.inputTokens / safeSteps) * 10),
          cachePer10: Math.round((s.cacheReadTokens / safeSteps) * 10),
          outputPer10: Math.round((s.outputTokens / safeSteps) * 10),
          cacheHitRate: calcCacheHitRate(s.inputTokens, s.cacheReadTokens)
        }))
        .sort((a, b) => {
          const score = (id) => (/neon|carbon|opus|pro/i.test(id) ? 0 : 1);
          return score(a.model) - score(b.model) || b.stepsPer10 - a.stepsPer10;
        });

      return {
        modeKey: m.modeKey,
        label: m.label,
        isOrchestrator: m.isOrchestrator,
        turns: m.turns,
        totalSteps: m.steps,
        avgSteps: Math.round((m.steps / safeTurns) * 10) / 10,
        inputPerTurn: Math.round(m.inputTokens / safeTurns),
        cachePerTurn: Math.round(m.cacheReadTokens / safeTurns),
        outputPerTurn: Math.round(m.outputTokens / safeTurns),
        inputPer10Steps,
        cachePer10Steps,
        outputPer10Steps,
        nonCachedPer10Steps: inputPer10Steps + outputPer10Steps,
        cacheHitRate: calcCacheHitRate(m.inputTokens, m.cacheReadTokens),
        modelBreakdown
      };
    })
    .sort((a, b) => b.turns - a.turns);

  const byProject = Array.from(projectMap.values())
    .map((p) => ({
      ...p,
      nonCachedTokens: p.inputTokens + p.outputTokens,
      cacheHitRate: calcCacheHitRate(p.inputTokens, p.cacheReadTokens)
    }))
    .sort((a, b) => b.nonCachedTokens - a.nonCachedTokens);

  const byDay = Array.from(dayMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);

  return {
    summary,
    modeComparison,
    byModel,
    byProject,
    byDay
  };
}
