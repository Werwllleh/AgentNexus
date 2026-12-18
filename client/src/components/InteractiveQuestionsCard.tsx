import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  HelpCircle,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  CheckSquare,
  Square,
  Send,
  Check,
  Edit3,
  MessageSquarePlus,
  ChevronUp,
  ChevronDown,
  ListChecks,
  RefreshCw,
  Clock
} from 'lucide-react';
import { ExtractedQuestion, formatStructuredAnswers, StructuredAnswerItem } from '../services/interactiveQuestions.ts';
import { reportUxTelemetry } from '../services/api.ts';

const reportedShownKeys = new Set<string>();

function getQuestionSourceBranch(questions: ExtractedQuestion[]): string {
  const first = questions?.[0];
  if (!first) return 'unknown';
  if (first.source === 'tool') return 'tool';
  if (first.id.startsWith('md-q-')) return 'wizard';
  if (first.id === 'md-question') return 'choice-block';
  if (first.id.startsWith('md-tail-q-')) return 'trailing-para';
  return first.source || 'markdown';
}

const TAB_STOP_WORDS = new Set([
  'как', 'какой', 'какая', 'какие', 'какое', 'каким', 'кому', 'куда', 'где', 'когда',
  'что', 'чего', 'чем', 'нужно', 'надо', 'стоит', 'можно', 'ли', 'для', 'на', 'в', 'во',
  'к', 'по', 'из', 'с', 'со', 'и', 'или', 'а', 'но', 'у', 'о', 'об', 'от', 'до', 'при',
  'будет', 'будут', 'быть', 'это', 'этот', 'эта', 'эти', 'мы', 'вы', 'нам', 'вам',
  'what', 'which', 'how', 'should', 'would', 'do', 'does', 'is', 'are', 'the', 'a', 'an', 'to', 'for', 'of', 'in'
]);

function getShortTabLabel(q: ExtractedQuestion, idx: number): string {
  if (q.shortTitle && q.shortTitle.trim()) {
    const clean = q.shortTitle.trim();
    return clean.length > 22 ? `${clean.slice(0, 20)}…` : clean;
  }
  const words = q.question
    .replace(/[«»"'()?!.,:;—–-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const meaningful: string[] = [];
  for (const w of words) {
    if (TAB_STOP_WORDS.has(w.toLowerCase())) continue;
    meaningful.push(w);
    if (meaningful.length >= 2) break;
  }
  if (meaningful.length > 0) {
    const joined = meaningful.join(' ');
    const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
    return capitalized.length > 20 ? `${capitalized.slice(0, 18)}…` : capitalized;
  }
  return `Вопрос ${idx + 1}`;
}

interface InteractiveQuestionsCardProps {
  questions: ExtractedQuestion[];
  variant?: 'dock' | 'inline';
  agentLabel?: string;
  isStreaming?: boolean;
  disabled?: boolean;
  isHistoric?: boolean;
  onSelectOption?: (optionText: string) => void;
  telemetryContext?: {
    projectId?: string | null;
    conversationId?: string | null;
    messageId?: string | null;
  };
}

interface QuestionAnswerState {
  selectedOptionIndices: number[];
  customText: string;
}

function getEffectiveAnswer(q: ExtractedQuestion, ans?: QuestionAnswerState): string {
  if (!ans) return '';
  const selectedTexts = ans.selectedOptionIndices
    .slice()
    .sort((a, b) => a - b)
    .map((idx) => q.options[idx]?.sendValue)
    .filter(Boolean);

  const custom = ans.customText.trim();
  if (selectedTexts.length > 0 && custom) {
    return `${selectedTexts.join(', ')} (${custom})`;
  }
  if (custom) return custom;
  return selectedTexts.join(', ');
}

export const InteractiveQuestionsCard: React.FC<InteractiveQuestionsCardProps> = ({
  questions,
  variant = 'inline',
  agentLabel = 'Агент',
  isStreaming = false,
  disabled = false,
  isHistoric = false,
  onSelectOption,
  telemetryContext
}) => {
  const [currentStep, setCurrentStep] = useState(0); // 0..N-1 = questions, N = confirmation step
  const [answers, setAnswers] = useState<Record<string, QuestionAnswerState>>({});
  const [noteText, setNoteText] = useState('');
  const [showNoteInput, setShowNoteInput] = useState(false);
  const [showOtherInput, setShowOtherInput] = useState(false);
  const [submittedPayload, setSubmittedPayload] = useState<string | null>(null);
  const [isCollapsed, setIsCollapsed] = useState(false);

  const otherInputRef = useRef<HTMLTextAreaElement>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);

  const autoResizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(40, el.scrollHeight))}px`;
  };
  const reportedShownKeyRef = useRef<string | null>(null);

  const totalQuestions = questions?.length || 0;
  const isSingleQuestion = totalQuestions === 1;
  const isConfirmationStep = !isSingleQuestion && currentStep >= totalQuestions;
  const isLocked = disabled || isStreaming || isHistoric || Boolean(submittedPayload);
  const isDock = variant === 'dock';

  // Reset state when question list changes (new assistant message)
  const questionsSignature = useMemo(
    () => (questions || []).map((q) => `${q.id}:${q.question}`).join('|'),
    [questions]
  );

  useEffect(() => {
    setCurrentStep(0);
    setAnswers({});
    setNoteText('');
    setShowNoteInput(false);
    setShowOtherInput(false);
    setSubmittedPayload(null);
    setIsCollapsed(false);
  }, [questionsSignature]);

  // Report 'shown' telemetry strictly once per messageId + signature across remounts
  useEffect(() => {
    if (isHistoric || isStreaming || !questions || totalQuestions === 0) return;
    const dedupKey = `${telemetryContext?.messageId || 'msg'}:${questionsSignature}`;
    if (reportedShownKeyRef.current === dedupKey || reportedShownKeys.has(dedupKey)) return;
    reportedShownKeyRef.current = dedupKey;
    reportedShownKeys.add(dedupKey);
    const first = questions[0];
    reportUxTelemetry({
      category: 'question_card',
      eventType: 'shown',
      projectId: telemetryContext?.projectId || null,
      conversationId: telemetryContext?.conversationId || null,
      messageId: telemetryContext?.messageId || null,
      sourceBranch: getQuestionSourceBranch(questions),
      details: {
        variant,
        questionsCount: totalQuestions,
        optionsCount: first.options.length,
        firstQuestion: first.question.slice(0, 180),
        optionTitles: first.options.slice(0, 6).map((o) => o.title.slice(0, 70))
      }
    });
  }, [isHistoric, isStreaming, questionsSignature, telemetryContext?.messageId, telemetryContext?.projectId, telemetryContext?.conversationId, variant]);

  const answeredCount = useMemo(() => {
    if (!questions) return 0;
    return questions.filter((q) => getEffectiveAnswer(q, answers[q.id]).length > 0).length;
  }, [questions, answers]);

  const activeQuestion = !isConfirmationStep && questions ? questions[currentStep] : null;
  const activeAnswer = activeQuestion ? answers[activeQuestion.id] : undefined;

  const updateAnswer = (qId: string, updater: (prev: QuestionAnswerState) => QuestionAnswerState) => {
    if (isLocked) return;
    setAnswers((prev) => {
      const cur = prev[qId] || { selectedOptionIndices: [], customText: '' };
      return { ...prev, [qId]: updater(cur) };
    });
  };

  const handleOptionClick = (q: ExtractedQuestion, optIdx: number) => {
    if (isLocked) return;
    updateAnswer(q.id, (prev) => {
      if (q.isMultiSelect) {
        const exists = prev.selectedOptionIndices.includes(optIdx);
        return {
          ...prev,
          selectedOptionIndices: exists
            ? prev.selectedOptionIndices.filter((i) => i !== optIdx)
            : [...prev.selectedOptionIndices, optIdx]
        };
      }
      const isSame = prev.selectedOptionIndices.length === 1 && prev.selectedOptionIndices[0] === optIdx;
      return {
        ...prev,
        selectedOptionIndices: isSame ? [] : [optIdx],
        customText: isSame ? prev.customText : ''
      };
    });
    if (!q.isMultiSelect) {
      setShowOtherInput(false);
    }
  };

  const handleCustomTextChange = (q: ExtractedQuestion, value: string) => {
    if (isLocked) return;
    updateAnswer(q.id, (prev) => ({
      selectedOptionIndices: !q.isMultiSelect && value.trim().length > 0 ? [] : prev.selectedOptionIndices,
      customText: value
    }));
  };

  const openOtherInput = () => {
    if (isLocked) return;
    setShowOtherInput(true);
    setTimeout(() => otherInputRef.current?.focus(), 0);
  };

  const openNoteInput = () => {
    if (isLocked) return;
    setShowNoteInput(true);
    setTimeout(() => noteInputRef.current?.focus(), 0);
  };

  const goNext = () => {
    if (currentStep < totalQuestions) {
      setCurrentStep((s) => Math.min(totalQuestions, s + 1));
      setShowOtherInput(false);
    }
  };

  const goPrev = () => {
    if (currentStep > 0) {
      setCurrentStep((s) => Math.max(0, s - 1));
      setShowOtherInput(false);
    }
  };

  const handleConfirmSubmit = () => {
    if (isLocked || !onSelectOption) return;

    const items: StructuredAnswerItem[] = [];
    questions.forEach((q, idx) => {
      const val = getEffectiveAnswer(q, answers[q.id]);
      if (val) {
        items.push({
          number: idx + 1,
          question: q.question,
          answer: val
        });
      }
    });

    const finalPayload =
      items.length > 0
        ? formatStructuredAnswers(items, noteText)
        : noteText.trim();
    if (!finalPayload) return;

    const usedOption = questions.some((q) => (answers[q.id]?.selectedOptionIndices?.length || 0) > 0);
    const usedCustom = questions.some((q) => Boolean(answers[q.id]?.customText?.trim()));
    reportUxTelemetry({
      category: 'question_card',
      eventType: usedOption ? 'submit_option' : 'submit_custom',
      projectId: telemetryContext?.projectId || null,
      conversationId: telemetryContext?.conversationId || null,
      messageId: telemetryContext?.messageId || null,
      sourceBranch: getQuestionSourceBranch(questions),
      details: {
        variant,
        questionsCount: totalQuestions,
        usedOption,
        usedCustom,
        hasNote: Boolean(noteText.trim()),
        firstQuestion: questions[0]?.question?.slice(0, 160) || null,
        optionsCount: questions[0]?.options?.length || 0
      }
    });

    setSubmittedPayload(finalPayload);
    onSelectOption(finalPayload);
  };

  const handleRethink = () => {
    if (isLocked || !onSelectOption) return;
    const base = 'Ни один из предложенных вариантов не подходит — подумай ещё и предложи альтернативные решения.';
    const extra = noteText.trim();
    const payload = extra ? `${base}\n\nЗаметка: ${extra}` : base;
    reportUxTelemetry({
      category: 'question_card',
      eventType: 'submit_none_fit',
      projectId: telemetryContext?.projectId || null,
      conversationId: telemetryContext?.conversationId || null,
      messageId: telemetryContext?.messageId || null,
      sourceBranch: getQuestionSourceBranch(questions),
      details: {
        variant,
        questionsCount: totalQuestions,
        hasNote: Boolean(extra),
        firstQuestion: questions[0]?.question?.slice(0, 180) || null,
        optionTitles: questions[0]?.options?.slice(0, 6).map((o) => o.title.slice(0, 70)) || []
      }
    });
    setSubmittedPayload(payload);
    onSelectOption(payload);
  };

  // Global keyboard shortcuts when card is expanded and user is not typing in an input
  useEffect(() => {
    if (isLocked || isCollapsed || !questions || totalQuestions === 0) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const isTypingInInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape') {
        if (isTypingInInput) {
          target.blur();
          return;
        }
        e.preventDefault();
        setIsCollapsed(true);
        return;
      }

      if (isTypingInInput) return;

      if (isConfirmationStep) {
        if (e.key === 'Enter' && !e.shiftKey && (answeredCount > 0 || noteText.trim())) {
          e.preventDefault();
          handleConfirmSubmit();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goPrev();
        }
        return;
      }

      if (!activeQuestion) return;

      // 1..9 selects option
      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < activeQuestion.options.length) {
          e.preventDefault();
          handleOptionClick(activeQuestion, idx);
        }
        return;
      }

      // 0 opens "Другое — свой ответ"
      if (e.key === '0' && activeQuestion.allowCustomInput) {
        e.preventDefault();
        openOtherInput();
        return;
      }

      // N (or Russian Т on same key) opens "Добавить заметку"
      if (e.key === 'n' || e.key === 'N' || e.key === 'т' || e.key === 'Т') {
        e.preventDefault();
        openNoteInput();
        return;
      }

      // Enter submits or advances
      if (e.key === 'Enter' && !e.shiftKey) {
        const hasVal = Boolean(getEffectiveAnswer(activeQuestion, activeAnswer) || noteText.trim());
        if (hasVal) {
          e.preventDefault();
          if (isSingleQuestion) {
            handleConfirmSubmit();
          } else {
            goNext();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!questions || totalQuestions === 0 || isHistoric || submittedPayload) {
    return null;
  }

  const hasCurrentSelection = Boolean(
    activeQuestion && (getEffectiveAnswer(activeQuestion, activeAnswer) || noteText.trim())
  );
  const optionsCount = activeQuestion?.options.length || 0;

  return (
    <div
      data-testid="interactive-question-card"
      data-variant={variant}
      className={isDock ? 'w-full' : 'mt-3.5 pt-3 border-t border-zinc-200/70 dark:border-zinc-800/70'}
    >
      <div
        className={`rounded-2xl border border-zinc-200/90 dark:border-white/12 bg-white dark:bg-[#141722] shadow-[0_4px_20px_-6px_rgba(15,23,42,0.10)] dark:shadow-[0_6px_24px_-6px_rgba(0,0,0,0.45)] overflow-hidden transition-all ${
          isDock && !isCollapsed ? 'flex flex-col max-h-[min(64dvh,560px)] sm:max-h-[min(68dvh,640px)]' : ''
        }`}
      >
        {/* Card Header: "[Agent] спрашивает" + step counter + collapse toggle */}
        <div
          className={`px-4 py-2.5 flex items-center justify-between gap-2 shrink-0 ${
            !isCollapsed ? 'border-b border-zinc-100 dark:border-white/[0.06]' : ''
          }`}
        >
          <button
            type="button"
            onClick={() => setIsCollapsed((v) => !v)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
          >
            <span className="w-6 h-6 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <HelpCircle className="w-3.5 h-3.5" />
            </span>
            <span className="text-[13px] font-semibold text-zinc-700 dark:text-zinc-200 shrink-0">
              {agentLabel} спрашивает
            </span>
            {!isSingleQuestion && (
              <span
                data-testid="wizard-step-label"
                className="text-xs text-zinc-400 dark:text-zinc-500 shrink-0"
              >
                {isConfirmationStep ? 'проверка' : `${currentStep + 1} из ${totalQuestions}`}
              </span>
            )}
            {isCollapsed && activeQuestion && (
              <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate min-w-0">
                — {activeQuestion.question}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="question-collapse-btn"
            onClick={() => setIsCollapsed((v) => !v)}
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition cursor-pointer shrink-0"
            title={isCollapsed ? 'Развернуть вопрос' : 'Свернуть (Esc)'}
            aria-label={isCollapsed ? 'Развернуть вопрос' : 'Свернуть вопрос'}
          >
            {isCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>

        {/* Multi-question Pill Tabs */}
        {!isCollapsed && !isSingleQuestion && (
          <div
            className="px-4 py-2 border-b border-zinc-100 dark:border-white/[0.06] flex flex-nowrap sm:flex-wrap items-center gap-1.5 shrink-0 overflow-x-auto sm:overflow-x-visible overscroll-x-contain"
            role="tablist"
            aria-label="Шаги опроса"
          >
            {questions.map((q, idx) => {
              const hasAns = getEffectiveAnswer(q, answers[q.id]).length > 0;
              const isCurrent = currentStep === idx;
              const tabLabel = getShortTabLabel(q, idx);
              return (
                <button
                  key={q.id}
                  type="button"
                  data-testid={`wizard-step-dot-${idx}`}
                  onClick={() => {
                    setCurrentStep(idx);
                    setShowOtherInput(false);
                  }}
                  title={q.question}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border transition cursor-pointer shrink-0 whitespace-nowrap ${
                    isCurrent
                      ? 'border-indigo-500 bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                      : hasAns
                      ? 'border-zinc-200/90 dark:border-white/12 bg-white dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-white/25'
                      : 'border-zinc-200/80 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] text-zinc-500 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-white/20'
                  }`}
                >
                  {hasAns ? (
                    <span className="w-4 h-4 rounded-full bg-emerald-500 text-white inline-flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  ) : (
                    <span className="w-4 h-4 rounded-full bg-zinc-200/80 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-300 text-[10px] font-semibold inline-flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                  )}
                  <span className="truncate max-w-[130px]">{tabLabel}</span>
                </button>
              );
            })}
            <button
              type="button"
              data-testid="wizard-step-dot-confirm"
              onClick={() => setCurrentStep(totalQuestions)}
              title="Проверить и отправить ответы"
              className={`px-2.5 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border transition cursor-pointer shrink-0 whitespace-nowrap ${
                isConfirmationStep
                  ? 'border-indigo-500 bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                  : 'border-zinc-200/80 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] text-zinc-500 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-white/20'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5 shrink-0" />
              <span>Проверить</span>
            </button>
          </div>
        )}

        {/* Body */}
        {!isCollapsed && (
          <div className={isDock ? 'p-3.5 sm:p-4 flex flex-col flex-1 min-h-0 gap-2.5' : 'p-3.5 sm:p-4 space-y-2.5'}>
            {!isConfirmationStep && activeQuestion ? (
              <>
                {/* Scrollable Question + Options + Custom Input + Note area (keeps footer actions always visible in dock) */}
                <div
                  data-testid="wizard-question-scroll-body"
                  className={isDock ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y space-y-2.5 pr-0.5' : 'space-y-2.5'}
                >
                {/* Question Prompt */}
                <h4 className="font-bold text-[14.5px] sm:text-[15px] text-zinc-900 dark:text-zinc-100 leading-snug">
                  {activeQuestion.question}
                </h4>

                {/* Options + Other Answer area */}
                <div className="space-y-2">
                {/* Full-width Numbered Option Cards */}
                {activeQuestion.options.length > 0 && (
                  <div className="space-y-2">
                    {activeQuestion.options.map((opt, idx) => {
                      const isSelected = Boolean(activeAnswer?.selectedOptionIndices.includes(idx));
                      return (
                        <button
                          key={idx}
                          type="button"
                          data-testid="interactive-option-btn"
                          data-selected={isSelected ? 'true' : 'false'}
                          disabled={isLocked}
                          onClick={() => handleOptionClick(activeQuestion, idx)}
                          className={`group w-full text-left px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-xl border transition-all flex items-start gap-3 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                            isSelected
                              ? 'border-indigo-500 bg-indigo-50/85 dark:bg-indigo-500/15 ring-1 ring-indigo-500/25 shadow-2xs'
                              : 'border-zinc-200/90 dark:border-white/10 bg-white dark:bg-white/[0.02] hover:border-indigo-400/70 dark:hover:border-indigo-500/45 hover:bg-zinc-50/80 dark:hover:bg-white/[0.04]'
                          }`}
                        >
                          <div className="mt-0.5 shrink-0">
                            {activeQuestion.isMultiSelect ? (
                              isSelected ? (
                                <CheckSquare className="w-4.5 h-4.5 text-indigo-600 dark:text-indigo-400" />
                              ) : (
                                <Square className="w-4.5 h-4.5 text-zinc-400" />
                              )
                            ) : (
                              <div
                                className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-semibold font-mono transition-colors border ${
                                  isSelected
                                    ? 'bg-indigo-600 border-indigo-600 text-white'
                                    : 'bg-zinc-50 dark:bg-zinc-800/90 border-zinc-200/90 dark:border-white/10 text-zinc-600 dark:text-zinc-300 group-hover:border-indigo-400/60 group-hover:text-indigo-600 dark:group-hover:text-indigo-300'
                                }`}
                              >
                                {isSelected ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : idx + 1}
                              </div>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-[13px] sm:text-[13.5px] text-zinc-900 dark:text-zinc-100 leading-snug">
                                {opt.title}
                              </span>
                              {opt.isRecommended && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/12 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                                  <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                  <span>Рекомендуется</span>
                                </span>
                              )}
                            </div>
                            {opt.description && (
                              <p className="text-[12px] sm:text-[12.5px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                                {opt.description}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Dashed "Другое — свой ответ" row (or active input when clicked / 0 pressed) */}
                {activeQuestion.allowCustomInput && (
                  showOtherInput || Boolean(activeAnswer?.customText) || activeQuestion.options.length === 0 ? (
                    <div className="relative">
                      <Edit3 className="w-3.5 h-3.5 text-indigo-500 absolute left-3.5 top-3 pointer-events-none" />
                      <textarea
                        ref={otherInputRef}
                        rows={2}
                        data-testid="wizard-custom-answer-input"
                        value={activeAnswer?.customText || ''}
                        disabled={isLocked}
                        onChange={(e) => {
                          handleCustomTextChange(activeQuestion, e.target.value);
                          autoResizeTextarea(e.currentTarget);
                        }}
                        onFocus={(e) => autoResizeTextarea(e.currentTarget)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (isSingleQuestion) {
                              handleConfirmSubmit();
                            } else {
                              goNext();
                            }
                          }
                        }}
                        placeholder="Введите свой ответ... (Shift+Enter — новая строка)"
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-xl text-[13px] leading-relaxed bg-white dark:bg-zinc-950/70 border border-indigo-400 dark:border-indigo-500/60 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden ring-2 ring-indigo-500/15 transition resize-y min-h-[56px] max-h-[180px] overflow-y-auto block"
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid="question-other-btn"
                      disabled={isLocked}
                      onClick={openOtherInput}
                      className="w-full text-left px-3 py-2 sm:px-3.5 rounded-xl border border-dashed border-zinc-300 dark:border-white/15 hover:border-indigo-400 dark:hover:border-indigo-500/50 hover:bg-zinc-50/70 dark:hover:bg-white/[0.03] transition flex items-center gap-3 cursor-pointer disabled:opacity-50"
                    >
                      <span className="w-6 h-6 rounded-lg bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200/80 dark:border-white/10 text-zinc-500 dark:text-zinc-400 flex items-center justify-center shrink-0">
                        <Edit3 className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-[13px] font-medium text-zinc-600 dark:text-zinc-300">
                        Другое — свой ответ
                      </span>
                    </button>
                  )
                )}
                </div>

                {/* Add Note Toggle & Optional Note Input */}
                <div className="pt-0.5">
                  {!showNoteInput && !noteText ? (
                    <button
                      type="button"
                      data-testid="question-add-note-btn"
                      disabled={isLocked}
                      onClick={openNoteInput}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition cursor-pointer"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                      <span>Добавить заметку</span>
                    </button>
                  ) : (
                    <div className="relative">
                      <MessageSquarePlus className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5 pointer-events-none" />
                      <textarea
                        ref={noteInputRef}
                        rows={2}
                        data-testid="question-note-input"
                        value={noteText}
                        disabled={isLocked}
                        onChange={(e) => {
                          setNoteText(e.target.value);
                          autoResizeTextarea(e.currentTarget);
                        }}
                        onFocus={(e) => autoResizeTextarea(e.currentTarget)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && hasCurrentSelection) {
                            e.preventDefault();
                            if (isSingleQuestion) handleConfirmSubmit();
                            else goNext();
                          }
                        }}
                        placeholder="Заметка или уточнение к ответу (необязательно)..."
                        className="w-full pl-9 pr-3 py-2 rounded-xl text-xs leading-relaxed bg-zinc-50/80 dark:bg-zinc-950/60 border border-zinc-200 dark:border-white/10 focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden transition resize-y min-h-[48px] max-h-[160px] overflow-y-auto block"
                      />
                    </div>
                  )}
                </div>
                </div>

                {/* Pinned Footer: Action Row + Keyboard Shortcuts Hint */}
                <div className={`space-y-1.5 ${isDock ? 'shrink-0 pt-2 border-t border-zinc-100 dark:border-white/[0.06]' : 'pt-0.5'}`}>
                  {/* Action Row: Rethink + Ask Later + Submit / Stepper */}
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <button
                        type="button"
                        data-testid="question-rethink-btn"
                        disabled={isLocked}
                        onClick={handleRethink}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-zinc-200/90 dark:border-white/12 bg-white dark:bg-white/[0.03] hover:bg-zinc-50 dark:hover:bg-white/[0.07] text-xs font-medium text-zinc-600 dark:text-zinc-300 transition cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>Ни один не подходит — подумай ещё</span>
                      </button>

                      <button
                        type="button"
                        data-testid="question-later-btn"
                        disabled={isLocked}
                        onClick={() => {
                          reportUxTelemetry({
                            category: 'question_card',
                            eventType: 'collapsed',
                            projectId: telemetryContext?.projectId || null,
                            conversationId: telemetryContext?.conversationId || null,
                            messageId: telemetryContext?.messageId || null,
                            sourceBranch: getQuestionSourceBranch(questions),
                            details: {
                              variant,
                              firstQuestion: questions[0]?.question?.slice(0, 160) || null
                            }
                          });
                          setIsCollapsed(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-zinc-200/90 dark:border-white/12 bg-white dark:bg-white/[0.03] hover:bg-zinc-50 dark:hover:bg-white/[0.07] text-xs font-medium text-zinc-600 dark:text-zinc-300 transition cursor-pointer disabled:opacity-50"
                      >
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>Спросить позже</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      {!isSingleQuestion && (
                        <button
                          type="button"
                          data-testid="wizard-prev-btn"
                          onClick={goPrev}
                          disabled={currentStep === 0}
                          className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 transition cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Назад</span>
                        </button>
                      )}

                      {isSingleQuestion ? (
                        <button
                          type="button"
                          data-testid="wizard-submit-btn"
                          disabled={isLocked || !hasCurrentSelection}
                          onClick={handleConfirmSubmit}
                          className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Отправить</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="wizard-next-btn"
                          onClick={goNext}
                          className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                        >
                          <span>{currentStep === totalQuestions - 1 ? 'К подтверждению' : 'Далее'}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Keyboard Shortcuts Hint (Desktop) */}
                  <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500 pt-0.5 select-none">
                    {optionsCount > 0 && <span>1–{optionsCount} выбрать ·</span>}
                    {activeQuestion.allowCustomInput && <span>0 — своё ·</span>}
                    <span>N — заметка ·</span>
                    <span>Enter ответить ·</span>
                    <span>Esc свернуть</span>
                  </div>
                </div>
              </>
            ) : (
              /* FINAL STEP: Confirmation & Summary ("Проверьте ответы") */
              <div
                className={isDock ? 'flex flex-col flex-1 min-h-0 gap-2.5' : 'space-y-3'}
                data-testid="wizard-confirmation-step"
              >
                <h4 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 shrink-0">
                  Проверьте ответы
                </h4>

                <div
                  data-testid="wizard-confirmation-list"
                  className={isDock ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y space-y-2 pr-0.5' : 'space-y-2'}
                >
                  {questions.map((q, idx) => {
                    const val = getEffectiveAnswer(q, answers[q.id]);
                    const tabLabel = getShortTabLabel(q, idx);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => setCurrentStep(idx)}
                        className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#10131e] border border-zinc-200/90 dark:border-white/10 hover:border-indigo-400/70 dark:hover:border-indigo-500/50 transition flex items-center justify-between gap-3 cursor-pointer group"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-xs text-zinc-500 dark:text-zinc-400 leading-snug">
                            <span className="inline-flex items-center px-1.5 py-0.5 mr-1.5 rounded-md bg-zinc-100 dark:bg-white/[0.07] text-[11px] font-medium text-zinc-600 dark:text-zinc-300 align-baseline">
                              {tabLabel}
                            </span>
                            <span>{q.question}</span>
                          </div>
                          <div
                            className={`text-[13.5px] leading-snug ${
                              val
                                ? 'font-semibold text-zinc-900 dark:text-zinc-100'
                                : 'text-zinc-400 dark:text-zinc-500 italic font-normal'
                            }`}
                          >
                            {val || 'Не указано (пропущено)'}
                          </div>
                        </div>
                        <Edit3 className="w-3.5 h-3.5 text-zinc-400 group-hover:text-indigo-500 shrink-0 transition" />
                      </button>
                    );
                  })}
                </div>

                {/* Pinned Footer: Optional extra comment + Confirmation Buttons */}
                <div className={isDock ? 'shrink-0 space-y-2.5 pt-2 border-t border-zinc-100 dark:border-white/[0.06]' : 'space-y-3'}>
                  {/* Optional extra comment */}
                  <div>
                    <input
                      type="text"
                      data-testid="wizard-extra-comment-input"
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey && (answeredCount > 0 || noteText.trim())) {
                          e.preventDefault();
                          handleConfirmSubmit();
                        }
                      }}
                      placeholder="Дополнительная заметка (необязательно)..."
                      className="w-full px-3 py-2 rounded-xl text-xs bg-zinc-50/70 dark:bg-zinc-950/70 border border-zinc-200 dark:border-white/10 focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden"
                    />
                  </div>

                  {/* Confirmation Footer */}
                  <div className={`flex items-center justify-between gap-2 ${isDock ? '' : 'pt-2 border-t border-zinc-100 dark:border-white/[0.06]'}`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      data-testid="wizard-prev-btn"
                      onClick={goPrev}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 transition cursor-pointer shrink-0"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Назад</span>
                    </button>
                    <span className="hidden sm:inline text-[11px] text-zinc-400 dark:text-zinc-500 truncate">
                      Enter — отправить · ← — назад
                    </span>
                  </div>

                  <button
                    type="button"
                    data-testid="wizard-submit-answers-btn"
                    disabled={isLocked || (answeredCount === 0 && !noteText.trim())}
                    onClick={handleConfirmSubmit}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition cursor-pointer shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Отправить ответы</span>
                  </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
