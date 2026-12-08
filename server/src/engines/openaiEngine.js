import { EventEmitter } from 'node:events';
import { BaseEngine } from './baseEngine.js';
import { accountManager } from '../accountManager.js';

export class OpenAIEngine extends BaseEngine {
  constructor() {
    super('openai', 'OpenAI / Codex', 'openai');
  }

  isAvailable() {
    return Boolean(accountManager.getActiveOpenAIKey());
  }

  getUnavailableReason() {
    return this.isAvailable()
      ? undefined
      : 'Добавьте OpenAI аккаунт в Админ-панели или задайте OPENAI_API_KEY в .env';
  }

  getModels() {
    return [
      {
        id: 'gpt-4o',
        name: 'GPT-4o (Omni)',
        badge: 'Рекомендуется',
        default: true,
        supportsEffort: false,
        supportsMode: false
      },
      {
        id: 'o3-mini',
        name: 'o3-mini (Reasoning)',
        badge: 'Глубокие вычисления',
        supportsEffort: true,
        supportsMode: false
      },
      {
        id: 'gpt-4o-mini',
        name: 'GPT-4o Mini',
        badge: 'Быстрый',
        supportsEffort: false,
        supportsMode: false
      }
    ];
  }

  resolveEffectiveModel(requestedModel) {
    if (!requestedModel || requestedModel === 'auto') return 'gpt-4o';
    const validIds = new Set(this.getModels().map((m) => m.id));
    return validIds.has(requestedModel) ? requestedModel : 'gpt-4o';
  }

  /**
   * Spawns or initiates a streaming turn for OpenAI API.
   * Returns a mockable child process interface with stdout and event emitter.
   */
  spawnProcess({ projectPath, prompt, model = 'gpt-4o', effort = 'high', history = [], apiKeyOverride = null }) {
    const apiKey = apiKeyOverride || accountManager.getActiveOpenAIKey();
    const effectiveModel = this.resolveEffectiveModel(model);
    const abortController = new AbortController();
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {
      abortController.abort();
      child.emit('close', 0);
    };

    if (!apiKey) {
      setTimeout(() => {
        child.stderr.emit(
          'data',
          Buffer.from('OPENAI_API_KEY не задан в .env файле. Укажите ключ в настройках сервера.\n')
        );
        child.emit('close', 1);
      }, 50);
      return child;
    }

    const mappedHistory = Array.isArray(history)
      ? history
          .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
          .slice(-16)
          .map((m) => ({ role: m.role, content: m.content }))
      : [];

    const requestBody = {
      model: effectiveModel,
      messages: [
        {
          role: 'system',
          content: `You are an expert software engineer assistant working inside project directory ${projectPath}.`
        },
        ...mappedHistory,
        { role: 'user', content: prompt }
      ],
      stream: true,
      stream_options: { include_usage: true }
    };

    if (effectiveModel.startsWith('o') && ['low', 'medium', 'high'].includes(effort)) {
      requestBody.reasoning_effort = effort;
    }

    (async () => {
      try {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          signal: abortController.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify(requestBody)
        });

        if (!res.ok) {
          const errText = await res.text();
          child.stderr.emit('data', Buffer.from(`OpenAI API error: ${errText}\n`));
          child.emit('close', 1);
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data: ')) continue;
            const dataStr = trimmed.slice(6);
            if (dataStr === '[DONE]') continue;

            try {
              const parsed = JSON.parse(dataStr);
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                const eventPayload =
                  JSON.stringify({
                    event: 'step_update',
                    step_update: {
                      step_type: 'agent_response',
                      text_delta: delta
                    }
                  }) + '\n';
                child.stdout.emit('data', Buffer.from(eventPayload));
              }
              if (parsed.usage && (parsed.usage.total_tokens || parsed.usage.prompt_tokens)) {
                const total = Number(parsed.usage.total_tokens) ||
                  ((Number(parsed.usage.prompt_tokens) || 0) + (Number(parsed.usage.completion_tokens) || 0));
                if (total > 0) {
                  child.stdout.emit('data', Buffer.from(JSON.stringify({ event: 'usage', context_tokens: total }) + '\n'));
                }
              }
            } catch {
              /* ignore parse error */
            }
          }
        }

        child.emit('close', 0);
      } catch (err) {
        if (err.name === 'AbortError') {
          return;
        }
        child.stderr.emit('data', Buffer.from(`OpenAI connection error: ${err.message}\n`));
        child.emit('close', 1);
      }
    })();

    return child;
  }

  normalizeEvent(raw) {
    if (!raw) return null;
    const event = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (event.event === 'step_update' && event.step_update?.text_delta) {
      return {
        type: 'text_delta',
        delta: event.step_update.text_delta
      };
    }
    if (event.event === 'usage' && event.context_tokens > 0) {
      return {
        type: 'usage',
        contextTokens: Number(event.context_tokens)
      };
    }
    return null;
  }
}
