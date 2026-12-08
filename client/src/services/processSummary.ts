import type { Step } from '../types.ts';
import type { AgentPlan } from './agentPlan.ts';

function pluralRu(n: number, one: string, few: string, many: string): string {
  const mod100 = Math.abs(n) % 100;
  const mod10 = Math.abs(n) % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${n} ${many}`;
  if (mod10 === 1) return `${n} ${one}`;
  if (mod10 >= 2 && mod10 <= 4) return `${n} ${few}`;
  return `${n} ${many}`;
}

function extractBasename(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const normalized = rawPath.trim().replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

function getStepFilePath(step: Step): string | null {
  const params = step.toolParams;
  if (!params || typeof params !== 'object') return null;
  return (
    extractBasename(params.Path) ||
    extractBasename(params.path) ||
    extractBasename(params.TargetFile) ||
    extractBasename(params.file_path) ||
    extractBasename(params.AbsolutePath) ||
    null
  );
}

function isNonZeroExitStep(step: Step): boolean {
  if (!step.toolOutput || typeof step.toolOutput !== 'string') return false;
  const match = step.toolOutput.match(/(?:exited with code|exit code[:\s]+)\s*(-?\d+)/i);
  if (match) {
    const code = Number(match[1]);
    return Number.isFinite(code) && code !== 0;
  }
  return false;
}

export interface ProcessSummaryResult {
  text: string;
  nonZeroExitCount: number;
}

/**
 * Builds a concise, human-readable Russian summary of agent steps:
 * e.g. "Выполнил 7 команд · изменил index.php · прочитал 2 файла · план: 1 из 3 · 17 с"
 */
export function buildProcessSummary(
  steps: Step[] = [],
  agentPlan: AgentPlan | null = null,
  totalDuration = 0,
  hasThinking = false,
  thinkingLength = 0
): ProcessSummaryResult {
  let cmdCount = 0;
  let searchCount = 0;
  let otherCount = 0;
  let nonZeroExitCount = 0;
  const editedFiles = new Set<string>();
  const readFiles = new Set<string>();

  for (const step of steps) {
    const name = (step.toolName || '').toLowerCase();
    if (name === 'update_steps' || name === 'todowrite' || name === 'todo_write') {
      continue;
    }

    if (name === 'run_command' || name === 'bash' || name === 'execute_command') {
      cmdCount += 1;
      if (isNonZeroExitStep(step)) {
        nonZeroExitCount += 1;
      }
      continue;
    }

    if (
      name === 'edit_file' ||
      name === 'write_file' ||
      name === 'write_to_file' ||
      name === 'replace_file_content' ||
      name === 'multi_replace_file_content' ||
      name === 'edit' ||
      name === 'multiedit' ||
      name === 'write'
    ) {
      const f = getStepFilePath(step);
      editedFiles.add(f || `file-${editedFiles.size + 1}`);
      continue;
    }

    if (name === 'read_file' || name === 'view_file' || name === 'read') {
      const f = getStepFilePath(step);
      readFiles.add(f || `read-${readFiles.size + 1}`);
      continue;
    }

    if (name.includes('grep') || name.includes('search') || name.includes('find') || name === 'glob') {
      searchCount += 1;
      continue;
    }

    otherCount += 1;
  }

  const parts: string[] = [];

  if (cmdCount > 0) {
    parts.push(`Выполнил ${pluralRu(cmdCount, 'команду', 'команды', 'команд')}`);
  }

  if (editedFiles.size === 1) {
    const [only] = Array.from(editedFiles);
    parts.push(only.startsWith('file-') ? 'изменил 1 файл' : `изменил ${only}`);
  } else if (editedFiles.size > 1) {
    parts.push(`изменил ${pluralRu(editedFiles.size, 'файл', 'файла', 'файлов')}`);
  }

  if (readFiles.size === 1) {
    const [only] = Array.from(readFiles);
    parts.push(only.startsWith('read-') ? 'прочитал 1 файл' : `прочитал ${only}`);
  } else if (readFiles.size > 1) {
    parts.push(`прочитал ${pluralRu(readFiles.size, 'файл', 'файла', 'файлов')}`);
  }

  if (searchCount > 0) {
    parts.push(`выполнил ${pluralRu(searchCount, 'поиск', 'поиска', 'поисков')}`);
  }

  if (otherCount > 0 && parts.length === 0) {
    parts.push(`Выполнил ${pluralRu(otherCount, 'действие', 'действия', 'действий')}`);
  } else if (otherCount > 0) {
    parts.push(`ещё ${pluralRu(otherCount, 'шаг', 'шага', 'шагов')}`);
  }

  if (agentPlan && agentPlan.totalCount > 0) {
    parts.push(`план: ${agentPlan.completedCount} из ${agentPlan.totalCount}`);
  }

  if (parts.length === 0 && hasThinking) {
    parts.push(`Размышления (~${Math.max(1, Math.ceil(thinkingLength / 4))} токенов)`);
  }

  if (totalDuration >= 1) {
    parts.push(`${Math.round(totalDuration)} с`);
  } else if (totalDuration > 0) {
    parts.push(`${totalDuration.toFixed(1)} с`);
  }

  let text = parts.join(' · ') || 'Ход работы и процессы';
  if (text.length > 0) {
    text = text[0].toUpperCase() + text.slice(1);
  }

  return { text, nonZeroExitCount };
}
