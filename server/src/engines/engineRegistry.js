import { GeminiEngine } from './geminiEngine.js';
import { ClaudeEngine } from './claudeEngine.js';
import { OpenAIEngine } from './openaiEngine.js';

class EngineRegistry {
  constructor() {
    this.engines = new Map();
    this.register(new GeminiEngine());
    this.register(new ClaudeEngine());
    this.register(new OpenAIEngine());
  }

  register(engine) {
    this.engines.set(engine.id, engine);
  }

  get(id = 'gemini') {
    return this.engines.get(id) || this.engines.get('gemini');
  }

  formatEngine(e, models) {
    const unavailableReason =
      typeof e.getUnavailableReason === 'function' ? e.getUnavailableReason() : undefined;
    const orchestratorDefaults =
      typeof e.getOrchestratorDefaults === 'function' ? e.getOrchestratorDefaults() : undefined;
    return {
      id: e.id,
      name: e.name,
      provider: e.provider,
      isAvailable: e.isAvailable(),
      ...(unavailableReason ? { unavailableReason } : {}),
      ...(orchestratorDefaults ? { orchestratorDefaults } : {}),
      models: models ?? e.getModels()
    };
  }

  getAll() {
    return Array.from(this.engines.values()).map((e) => this.formatEngine(e));
  }

  async getAllAsync(forceRefresh = false) {
    const engines = Array.from(this.engines.values());
    const results = await Promise.all(
      engines.map(async (e) => {
        if (typeof e.refreshModels === 'function') {
          const models = await e.refreshModels(forceRefresh);
          return this.formatEngine(e, models);
        }
        return this.formatEngine(e);
      })
    );
    return results;
  }
}

export const engineRegistry = new EngineRegistry();
