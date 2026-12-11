import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { BaseEngine } from './baseEngine.js';
import { accountManager } from '../accountManager.js';

function resolveBinary(envVar, binaryName) {
  if (envVar && fs.existsSync(envVar)) return envVar;
  try {
    const found = execFileSync('which', [binaryName], {
      encoding: 'utf-8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (found && fs.existsSync(found)) return found;
  } catch {
    // ignore
  }
  const homeCandidate = path.join(os.homedir(), '.local', 'bin', binaryName);
  return homeCandidate;
}

function stripAnsiAndSpinners(str) {
  // Remove ANSI escape sequences
  let cleaned = str.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  // Handle carriage return overwrites (spinner lines) by keeping text after last \r on each line
  cleaned = cleaned
    .split('\n')
    .map((line) => {
      const idx = line.lastIndexOf('\r');
      return idx >= 0 ? line.slice(idx + 1) : line;
    })
    .join('\n');
  return cleaned;
}

export class GeminiEngine extends BaseEngine {
  constructor() {
    super('gemini', 'Gemini Antigravity', 'google');
    this.binPath = resolveBinary(process.env.AGY_BIN_PATH, 'agy');
    this.cachedModels = null;
    this.hasLiveModels = false;
    this.lastFetchTime = 0;
    this.cacheTtlMs = 10 * 60 * 1000; // 10 min for live models
    this.fallbackTtlMs = 15 * 1000; // 15 sec retry for fallback
    this.fetchPromise = null;

    if (this.isAvailable()) {
      this.refreshModels().catch((err) => {
        console.warn('[GeminiEngine] Не удалось предварительно загрузить модели:', err.message);
      });
    }
  }

  isAvailable() {
    return fs.existsSync(this.binPath);
  }

  getUnavailableReason() {
    return this.isAvailable() ? undefined : 'CLI-утилита agy не найдена в системе';
  }

  readCliSettings() {
    try {
      const settingsPath = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
      if (!fs.existsSync(settingsPath)) return {};
      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  readDefaultCliModelHint() {
    const raw = this.readCliSettings();
    if (typeof raw?.model === 'string' && raw.model.trim()) {
      return raw.model.trim();
    }
    return null;
  }

  isOrchestratorModelIdOrName(val) {
    return Boolean(val && /orchestrator/i.test(String(val)));
  }

  doesCliDefaultSupportEffort(hint) {
    if (!hint) return true;
    const str = String(hint).trim();
    if (!str) return true;
    if (this.isOrchestratorModelIdOrName(str)) return false;
    if (/\((?:low|medium|high|minimal|xhigh|max)\)\s*$/i.test(str)) return false;
    if (/-(?:low|medium|high|minimal|xhigh|max)\s*$/i.test(str)) return false;
    return true;
  }

  getOrchestratorDefaults() {
    const settings = this.readCliSettings();
    const orch = settings?.orchestrator && typeof settings.orchestrator === 'object'
      ? settings.orchestrator
      : {};
    const defaultModel = typeof settings?.model === 'string' && settings.model.trim()
      ? settings.model.trim()
      : null;
    const defaultPlanner = typeof orch.planner === 'string' && orch.planner.trim()
      ? orch.planner.trim()
      : null;
    const defaultExecutor = typeof orch.executor === 'string' && orch.executor.trim()
      ? orch.executor.trim()
      : null;

    const findMatchingId = (rawNameOrId) => {
      if (!rawNameOrId || !Array.isArray(this.cachedModels)) return null;
      const lower = rawNameOrId.toLowerCase();
      const found = this.cachedModels.find(
        (m) => !m.isOrchestrator && m.id !== 'auto' && (m.id === rawNameOrId || m.name.toLowerCase() === lower)
      );
      return found ? found.id : null;
    };

    return {
      defaultModel,
      defaultPlanner,
      defaultExecutor,
      defaultPlannerId: findMatchingId(defaultPlanner),
      defaultExecutorId: findMatchingId(defaultExecutor)
    };
  }

  buildAutoModelEntry() {
    const settings = this.readCliSettings();
    const hint = typeof settings?.model === 'string' && settings.model.trim() ? settings.model.trim() : null;
    const isOrch = this.isOrchestratorModelIdOrName(hint);
    return {
      id: 'auto',
      name: 'Auto (CLI по умолчанию)',
      badge: 'Рекомендуется',
      description: hint ? `Профиль CLI: ${hint}` : 'Автоматический выбор модели agy',
      default: true,
      ...(isOrch ? { isOrchestrator: true } : {}),
      supportsEffort: this.doesCliDefaultSupportEffort(hint),
      supportsMode: true
    };
  }

  getFallbackModels() {
    return [this.buildAutoModelEntry()];
  }

  parseModelsOutput(stdout) {
    if (!stdout || typeof stdout !== 'string') return [];
    const cleaned = stripAnsiAndSpinners(stdout);
    const lines = cleaned.split('\n');
    const list = [];
    const seen = new Set();

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^fetching available models/i.test(line)) continue;
      if (/^(usage|flags|error):/i.test(line)) continue;

      const match = line.match(/^([a-zA-Z0-9._:-]+)\s+(.+)$/);
      if (!match) continue;

      const id = match[1].trim();
      const name = match[2].trim();
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);

      const lowerId = id.toLowerCase();
      const isOrchestrator = this.isOrchestratorModelIdOrName(id) || this.isOrchestratorModelIdOrName(name);
      const effortMatch = lowerId.match(/-(low|medium|high|xhigh|max)$/);
      const bakedEffort = effortMatch ? effortMatch[1] : undefined;

      let badge;
      if (isOrchestrator) {
        badge = 'Оркестратор';
      } else if (lowerId.includes('xhigh') || lowerId.includes('max')) {
        badge = 'Максимум';
      } else if (lowerId.includes('high') || lowerId.includes('opus')) {
        badge = 'Глубокий анализ';
      } else if (lowerId.includes('medium')) {
        badge = 'Баланс';
      } else if (lowerId.includes('low') || lowerId.includes('flash') || lowerId.includes('lite')) {
        badge = 'Быстрый';
      } else if (lowerId.startsWith('claude')) {
        badge = 'Anthropic';
      } else if (lowerId.startsWith('gpt')) {
        badge = 'Open-Source';
      }

      list.push({
        id,
        name,
        ...(badge ? { badge } : {}),
        ...(isOrchestrator ? { isOrchestrator: true } : {}),
        ...(bakedEffort ? { bakedEffort } : {}),
        supportsEffort: false,
        supportsMode: true
      });
    }

    // Normalize effort ordering within each model family: minimal -> low -> medium -> high -> xhigh -> max
    const EFFORT_RANK = { minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5, max: 6 };
    const getFamilyKey = (m) =>
      String(m.id || '')
        .toLowerCase()
        .replace(/-(?:minimal|low|medium|high|xhigh|max)$/, '');
    const getEffortRank = (m) => {
      const e = m.bakedEffort || String(m.id || '').toLowerCase().match(/-(minimal|low|medium|high|xhigh|max)$/)?.[1];
      return e ? (EFFORT_RANK[e] || 99) : 0;
    };

    const familyOrder = new Map();
    list.forEach((m) => {
      const fam = getFamilyKey(m);
      if (!familyOrder.has(fam)) familyOrder.set(fam, familyOrder.size);
    });

    list.sort((a, b) => {
      if (a.id === 'auto') return -1;
      if (b.id === 'auto') return 1;
      const fa = familyOrder.get(getFamilyKey(a)) ?? 999;
      const fb = familyOrder.get(getFamilyKey(b)) ?? 999;
      if (fa !== fb) return fa - fb;
      return getEffortRank(a) - getEffortRank(b);
    });

    return list;
  }

  invalidateModelsCache() {
    this.lastFetchTime = 0;
    this.cachedModels = null;
    this.hasLiveModels = false;
  }

  async refreshModels(force = false) {
    if (!this.isAvailable()) {
      this.cachedModels = this.getFallbackModels();
      this.hasLiveModels = false;
      this.lastFetchTime = Date.now();
      return this.cachedModels;
    }

    const now = Date.now();
    const ttl = this.hasLiveModels ? this.cacheTtlMs : this.fallbackTtlMs;
    if (!force && this.cachedModels && now - this.lastFetchTime < ttl) {
      return this.cachedModels;
    }

    if (this.fetchPromise) {
      return this.fetchPromise;
    }

    this.fetchPromise = new Promise((resolve) => {
      execFile(
        this.binPath,
        ['models'],
        { timeout: 10000, maxBuffer: 1024 * 1024, env: { ...accountManager.getActiveAccountEnv('gemini'), TERM: 'dumb' } },
        (err, stdout) => {
          this.fetchPromise = null;
          if (err) {
            console.warn(`[GeminiEngine] Ошибка при вызове ${this.binPath} models:`, err.message);
            if (!this.cachedModels) {
              this.cachedModels = this.getFallbackModels();
              this.hasLiveModels = false;
            }
            this.lastFetchTime = Date.now();
            resolve(this.cachedModels);
            return;
          }

          const parsed = this.parseModelsOutput(stdout);
          if (parsed.length > 0) {
            this.cachedModels = [this.buildAutoModelEntry(), ...parsed];
            this.hasLiveModels = true;
            this.lastFetchTime = Date.now();
            console.log(`[GeminiEngine] Успешно загружено моделей из agy: ${parsed.length}`);
          } else {
            if (!this.cachedModels) {
              this.cachedModels = this.getFallbackModels();
            }
            this.hasLiveModels = false;
            this.lastFetchTime = Date.now();
          }
          resolve(this.cachedModels);
        }
      );
    });

    return this.fetchPromise;
  }

  getModels() {
    const now = Date.now();
    const ttl = this.hasLiveModels ? this.cacheTtlMs : this.fallbackTtlMs;
    const isExpired = !this.lastFetchTime || now - this.lastFetchTime > ttl;

    if (this.cachedModels && !isExpired) {
      return this.cachedModels;
    }

    if (this.cachedModels && isExpired) {
      this.refreshModels().catch(() => {});
      return this.cachedModels;
    }

    // Non-blocking warm-up if not yet cached
    this.refreshModels().catch(() => {});
    return this.getFallbackModels();
  }

  resolveEffectiveModel(requestedModel) {
    if (!requestedModel || requestedModel === 'auto') {
      return 'auto';
    }
    if (this.hasLiveModels && Array.isArray(this.cachedModels)) {
      const exists = this.cachedModels.some((m) => m.id === requestedModel);
      if (!exists) {
        console.warn(
          `[GeminiEngine] Модель "${requestedModel}" отсутствует в списке доступных моделей agy — используется auto`
        );
        return 'auto';
      }
    }
    return requestedModel;
  }

  resolveSubModel(requestedModel) {
    if (!requestedModel || requestedModel === 'auto') {
      return null;
    }
    const raw = String(requestedModel).trim();
    if (!raw || raw === 'auto') return null;

    if (Array.isArray(this.cachedModels) && this.cachedModels.length > 0) {
      const lower = raw.toLowerCase();
      const found = this.cachedModels.find((m) => m.id === raw || m.name.toLowerCase() === lower);
      if (found) {
        if (found.id === 'auto' || found.isOrchestrator) {
          return null;
        }
        return { id: found.id, name: found.name };
      }
      if (this.hasLiveModels) {
        return null;
      }
    }

    if (this.isOrchestratorModelIdOrName(raw)) {
      return null;
    }
    return { id: raw, name: raw };
  }

  buildSpawnArgs({
    prompt,
    mode = 'auto',
    effort = 'high',
    resumeId = null,
    model = 'auto',
    plannerModel = null,
    executorModel = null,
    chatSandboxed = false,
    readOnlyMode = false
  }) {
    const effectiveModel = this.resolveEffectiveModel(model);
    const args = ['--output-format', 'stream-json'];

    if (chatSandboxed) {
      // Sandboxed AI chat (Option B): allow read_file (own uploads) & write_file (own sandbox dir)
      // via --sandbox + --mode accept-edits, NO --dangerously-skip-permissions, NO slash commands
      args.push('--sandbox', '--disable-slash-commands', '--mode', 'accept-edits');
    } else if (readOnlyMode) {
      // Observer / Plan-only mode on a project: NO --dangerously-skip-permissions, force sandbox + plan mode
      args.push('--sandbox', '--disable-slash-commands', '--mode', 'plan');
    } else {
      args.push('--dangerously-skip-permissions');
      if (mode && mode !== 'auto' && mode !== 'default') {
        args.push('--mode', mode);
      }
    }

    if (resumeId) {
      args.push('--conversation', resumeId);
    }

    if (effectiveModel && effectiveModel !== 'auto') {
      args.push('--model', effectiveModel);
    }

    const defaultCliHint = effectiveModel === 'auto' ? this.readDefaultCliModelHint() : null;
    const isOrchestratorSession =
      (effectiveModel !== 'auto' && this.isOrchestratorModelIdOrName(effectiveModel)) ||
      (effectiveModel === 'auto' && this.isOrchestratorModelIdOrName(defaultCliHint));

    // IMPORTANT: agy rejects --effort when a specific model is passed OR when the CLI default
    // model is an Orchestrator / baked-effort model (e.g. "Orchestrator (Neon)").
    if (effort && effectiveModel === 'auto' && !isOrchestratorSession && this.doesCliDefaultSupportEffort(defaultCliHint)) {
      args.push('--effort', effort);
    }

    let resolvedPlanner = null;
    let resolvedExecutor = null;
    if (isOrchestratorSession) {
      resolvedPlanner = this.resolveSubModel(plannerModel);
      resolvedExecutor = this.resolveSubModel(executorModel);
      if (resolvedPlanner || resolvedExecutor) {
        const orchestratorOverride = {};
        if (resolvedPlanner) orchestratorOverride.planner = resolvedPlanner.name;
        if (resolvedExecutor) orchestratorOverride.executor = resolvedExecutor.name;
        args.push('--settings', JSON.stringify({ orchestrator: orchestratorOverride }));
      }
    }

    args.push('-p', prompt);
    return { args, effectiveModel, resolvedPlanner, resolvedExecutor };
  }

  spawnProcess({
    projectPath,
    prompt,
    mode = 'auto',
    effort = 'high',
    resumeId = null,
    model = 'auto',
    plannerModel = null,
    executorModel = null,
    redactLogs = false,
    chatSandboxed = false,
    readOnlyMode = false,
    envOverrides = null
  }) {
    const { args } = this.buildSpawnArgs({
      prompt,
      mode,
      effort,
      resumeId,
      model,
      plannerModel,
      executorModel,
      chatSandboxed,
      readOnlyMode
    });
    if (redactLogs) {
      console.log(`[GeminiEngine] Spawning ${this.binPath} (prompt redacted — contains secret)`);
    } else {
      console.log(`[GeminiEngine] Spawning ${this.binPath} with args:`, args.join(' '));
    }

    return spawn(this.binPath, args, {
      cwd: projectPath,
      env: { ...(envOverrides || accountManager.getActiveAccountEnv('gemini')), TERM: 'xterm-256color' },
      detached: true
    });
  }

  /**
   * Normalizes agy stream-json events.
   */
  normalizeEvent(raw) {
    if (!raw) return null;
    const event = typeof raw === 'string' ? JSON.parse(raw) : raw;

    if (event.event === 'init') {
      return {
        type: 'init',
        conversationId: event.conversation_id,
        tools: event.init?.tools || []
      };
    }

    if (event.event === 'step_update' && event.step_update) {
      const su = event.step_update;

      if (su.step_type === 'agent_response') {
        if (su.text_delta) {
          return {
            type: 'text_delta',
            delta: su.text_delta
          };
        }
        if (su.state === 'ACTIVE') {
          return { type: 'agent_thinking' };
        }
      }

      if (su.step_type === 'tool') {
        return {
          type: 'tool_update',
          stepIndex: su.step_index,
          toolName: su.tool_name,
          toolParams: su.tool_info?.parameters || null,
          toolOutput: su.tool_info?.output || null,
          status: su.state === 'DONE' ? 'done' : 'active',
          durationSeconds: su.duration_seconds || null
        };
      }
    }

    if (event.event === 'result') {
      return {
        type: 'result',
        finalText: event.result?.response || ''
      };
    }

    return null;
  }
}
