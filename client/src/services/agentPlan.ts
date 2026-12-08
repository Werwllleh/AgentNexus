import type { Step } from '../types.ts';

export type PlanStepStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';

export interface AgentPlanStep {
  title: string;
  status: PlanStepStatus;
}

export interface AgentPlan {
  steps: AgentPlanStep[];
  completedCount: number;
  doneCount: number;
  inProgressCount: number;
  failedCount: number;
  totalCount: number;
  activeStepIndex: number;
  activeStep: AgentPlanStep | null;
  progressPercent: number;
  allCompleted: boolean;
  sourceTool: string;
}

const PLAN_TOOL_NAMES = new Set(['update_steps', 'TodoWrite', 'todo_write']);

function normalizePlanStatus(raw: unknown): PlanStepStatus {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'done' || s === 'completed' || s === 'complete') return 'done';
  if (s === 'in_progress' || s === 'in-progress' || s === 'active' || s === 'running') return 'in_progress';
  if (s === 'skipped' || s === 'cancelled' || s === 'canceled') return 'skipped';
  if (s === 'failed' || s === 'error') return 'failed';
  return 'pending';
}

function parseParams(rawParams: unknown): Record<string, any> | null {
  if (!rawParams) return null;
  if (typeof rawParams === 'string') {
    try {
      const parsed = JSON.parse(rawParams);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return typeof rawParams === 'object' ? (rawParams as Record<string, any>) : null;
}

function extractRawStepsFromTool(toolName: string, params: Record<string, any>): AgentPlanStep[] {
  const list = toolName === 'update_steps'
    ? (Array.isArray(params.steps) ? params.steps : null)
    : (Array.isArray(params.todos) ? params.todos : Array.isArray(params.steps) ? params.steps : null);

  if (!list || list.length === 0) return [];

  const result: AgentPlanStep[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawTitle = item.title ?? item.content ?? item.activeForm ?? '';
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
    if (!title) continue;
    result.push({
      title,
      status: normalizePlanStatus(item.status)
    });
  }
  return result;
}

/**
 * Extracts the latest structured plan snapshot emitted by update_steps / TodoWrite.
 */
export function extractAgentPlan(steps?: Step[] | null): AgentPlan | null {
  if (!Array.isArray(steps) || steps.length === 0) return null;

  const sorted = [...steps].sort((a, b) => (a.stepIndex ?? 0) - (b.stepIndex ?? 0));

  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const step = sorted[i];
    if (!step?.toolName || !PLAN_TOOL_NAMES.has(step.toolName)) continue;

    const params = parseParams(step.toolParams);
    if (!params) continue;

    const extracted = extractRawStepsFromTool(step.toolName, params);
    if (extracted.length === 0) continue;

    let doneCount = 0;
    let skippedCount = 0;
    let inProgressCount = 0;
    let failedCount = 0;
    let activeStepIndex = -1;

    extracted.forEach((s, idx) => {
      if (s.status === 'done') doneCount += 1;
      else if (s.status === 'skipped') skippedCount += 1;
      else if (s.status === 'failed') failedCount += 1;
      else if (s.status === 'in_progress') {
        inProgressCount += 1;
        if (activeStepIndex === -1) activeStepIndex = idx;
      }
    });

    const completedCount = doneCount + skippedCount;
    const totalCount = extracted.length;
    const progressPercent = Math.round((completedCount / totalCount) * 100);
    const allCompleted = completedCount === totalCount && failedCount === 0;

    return {
      steps: extracted,
      completedCount,
      doneCount,
      inProgressCount,
      failedCount,
      totalCount,
      activeStepIndex,
      activeStep: activeStepIndex >= 0 ? extracted[activeStepIndex] : null,
      progressPercent,
      allCompleted,
      sourceTool: step.toolName
    };
  }

  return null;
}
