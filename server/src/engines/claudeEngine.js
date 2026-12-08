import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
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
  return path.join(os.homedir(), '.local', 'bin', binaryName);
}

const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

export class ClaudeEngine extends BaseEngine {
  constructor() {
    super('claude', 'Claude Code', 'anthropic');
    this.binPath = resolveBinary(process.env.CLAUDE_BIN_PATH, 'claude');
  }

  isAvailable() {
    if (!fs.existsSync(this.binPath)) return false;
    const active = accountManager.getActiveAccount('claude');
    if (!active) return false;
    if (!accountManager.hasAccountCredentials(active)) return false;
    if (
      active.last_status === 'error' ||
      active.last_status === 'needs_auth' ||
      active.last_status === 'disabled'
    ) {
      return false;
    }
    return true;
  }

  getUnavailableReason() {
    if (!fs.existsSync(this.binPath)) {
      return 'CLI-утилита claude не найдена в системе';
    }
    const active = accountManager.getActiveAccount('claude');
    if (active?.last_error) {
      return active.last_error;
    }
    return 'Подключите рабочий аккаунт Claude в Админ → Аккаунты';
  }

  getModels() {
    return [
      {
        id: 'sonnet',
        name: 'Claude Sonnet',
        badge: 'Рекомендуется',
        default: true,
        supportsEffort: true,
        supportsMode: true
      },
      {
        id: 'opus',
        name: 'Claude Opus',
        badge: 'Глубокий анализ',
        supportsEffort: true,
        supportsMode: true
      },
      {
        id: 'haiku',
        name: 'Claude Haiku',
        badge: 'Быстрый',
        supportsEffort: false,
        supportsMode: true
      }
    ];
  }

  resolveEffectiveModel(requestedModel) {
    if (!requestedModel || requestedModel === 'auto') return 'sonnet';
    const validIds = new Set(this.getModels().map((m) => m.id));
    if (validIds.has(requestedModel) || /^claude-/i.test(requestedModel)) {
      return requestedModel;
    }
    return 'sonnet';
  }

  buildSpawnArgs({
    prompt,
    mode = 'auto',
    effort = 'high',
    resumeId = null,
    model = 'sonnet',
    chatSandboxed = false,
    readOnlyMode = false
  }) {
    const effectiveModel = this.resolveEffectiveModel(model);
    const args = [
      '-p', prompt,
      '--output-format=stream-json',
      '--verbose',
      '--include-partial-messages'
    ];

    if (chatSandboxed) {
      args.push(
        '--permission-mode', 'acceptEdits',
        '--disable-slash-commands',
        '--disallowed-tools', 'Bash Edit MultiEdit NotebookEdit Glob Grep WebFetch WebSearch Agent'
      );
    } else if (readOnlyMode || mode === 'plan') {
      args.push('--permission-mode', 'plan');
      if (readOnlyMode) {
        args.push('--disable-slash-commands', '--disallowed-tools', 'Bash Edit Write MultiEdit NotebookEdit');
      }
    } else {
      args.push('--dangerously-skip-permissions');
    }

    if (resumeId) {
      args.push('--resume', resumeId);
    }

    if (effectiveModel) {
      args.push('--model', effectiveModel);
    }

    if (effort && effectiveModel !== 'haiku' && VALID_EFFORTS.has(String(effort).toLowerCase())) {
      args.push('--effort', String(effort).toLowerCase());
    }

    return { args, effectiveModel };
  }

  spawnProcess({
    projectPath,
    prompt,
    mode = 'auto',
    effort = 'high',
    resumeId = null,
    model = 'sonnet',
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
      chatSandboxed,
      readOnlyMode
    });
    if (redactLogs) {
      console.log(`[ClaudeEngine] Spawning ${this.binPath} (prompt redacted — contains secret)`);
    } else {
      console.log(`[ClaudeEngine] Spawning ${this.binPath} with args:`, args.join(' '));
    }

    return spawn(this.binPath, args, {
      cwd: projectPath,
      env: { ...(envOverrides || accountManager.getActiveAccountEnv('claude')), TERM: 'xterm-256color' },
      detached: true
    });
  }

  /**
   * Normalizes Claude Code stream-json events.
   */
  normalizeEvent(raw) {
    if (!raw) return null;
    const event = typeof raw === 'string' ? JSON.parse(raw) : raw;

    if (event.session_id && (event.type === 'system' || !event.type)) {
      return {
        type: 'init',
        conversationId: event.session_id,
        tools: event.tools || []
      };
    }

    if (event.type === 'assistant' && event.message) {
      const msgUsage = event.message.usage;
      const contextTokens = msgUsage
        ? (Number(msgUsage.input_tokens) || 0) +
          (Number(msgUsage.cache_read_input_tokens) || 0) +
          (Number(msgUsage.cache_creation_input_tokens) || 0) +
          (Number(msgUsage.output_tokens) || 0)
        : null;
      const contents = event.message.content || [];
      const textParts = [];
      const toolCalls = [];

      for (const item of contents) {
        if (item.type === 'text' && item.text) {
          textParts.push(item.text);
        } else if (item.type === 'tool_use') {
          toolCalls.push({
            toolName: item.name,
            toolParams: item.input,
            toolId: item.id
          });
        }
      }

      if (event.is_api_error_message || event.error) {
        return {
          type: 'error',
          error: textParts.join('\n') || event.error || 'Claude API Error'
        };
      }

      if (textParts.length > 0) {
        return {
          type: 'text_delta',
          delta: textParts.join(''),
          fullText: textParts.join(''),
          ...(contextTokens && contextTokens > 0 ? { contextTokens } : {})
        };
      }

      if (toolCalls.length > 0) {
        const first = toolCalls[0];
        return {
          type: 'tool_update',
          stepIndex: 1,
          toolId: first.toolId,
          toolName: first.toolName,
          toolParams: first.toolParams,
          status: 'active',
          ...(contextTokens && contextTokens > 0 ? { contextTokens } : {})
        };
      }

      if (contextTokens && contextTokens > 0) {
        return {
          type: 'usage',
          contextTokens
        };
      }
    }

    if (event.type === 'tool_result' || event.type === 'tool_response') {
      return {
        type: 'tool_update',
        stepIndex: 1,
        toolName: event.tool_name || 'tool',
        toolOutput: event.output || event.stdout || '',
        status: 'done'
      };
    }

    if (event.type === 'result') {
      if (event.is_error) {
        return {
          type: 'error',
          error: event.result || 'Claude execution finished with error'
        };
      }
      const resUsage = event.usage;
      const contextTokens = resUsage
        ? (Number(resUsage.input_tokens) || 0) +
          (Number(resUsage.cache_read_input_tokens) || 0) +
          (Number(resUsage.cache_creation_input_tokens) || 0) +
          (Number(resUsage.output_tokens) || 0)
        : null;
      return {
        type: 'result',
        finalText: typeof event.result === 'string' ? event.result : JSON.stringify(event.result),
        ...(contextTokens && contextTokens > 0 ? { contextTokens } : {})
      };
    }

    return null;
  }
}
