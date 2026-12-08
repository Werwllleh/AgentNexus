import React, { useState, useMemo, useEffect } from 'react';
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
  ListChecks
} from 'lucide-react';
import { ExtractedQuestion, formatStructuredAnswers, StructuredAnswerItem } from '../services/interactiveQuestions.ts';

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
  isStreaming?: boolean;
  disabled?: boolean;
  isHistoric?: boolean;
  onSelectOption?: (optionText: string) => void;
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
  isStreaming = false,
  disabled = false,
  isHistoric = false,
  onSelectOption
}) => {
  const [currentStep, setCurrentStep] = useState(0); // 0..N-1 = questions, N = confirmation step
  const [answers, setAnswers] = useState<Record<string, QuestionAnswerState>>({});
  const [extraComment, setExtraComment] = useState('');
  const [submittedPayload, setSubmittedPayload] = useState<string | null>(null);
  const [showQuickCustomInput, setShowQuickCustomInput] = useState(false);
  const [quickCustomValue, setQuickCustomValue] = useState('');
  const [isCollapsed, setIsCollapsed] = useState(false);

  const totalQuestions = questions?.length || 0;
  const isSingleQuestion = totalQuestions === 1;
  const isConfirmationStep = !isSingleQuestion && currentStep >= totalQuestions;
  const isLocked = disabled || isStreaming || isHistoric || Boolean(submittedPayload);

  const answeredCount = useMemo(() => {
    if (!questions) return 0;
    return questions.filter((q) => getEffectiveAnswer(q, answers[q.id]).length > 0).length;
  }, [questions, answers]);

  // Keyboard shortcuts on confirmation step: Enter to submit, ArrowLeft to go back
  useEffect(() => {
    if (!isConfirmationStep || isLocked || isCollapsed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingInInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (isTypingInInput) return;

      if (e.key === 'Enter' && !e.shiftKey && (answeredCount > 0 || extraComment.trim())) {
        e.preventDefault();
        handleConfirmSubmit();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!questions || totalQuestions === 0) return null;

  const activeQuestion = !isConfirmationStep ? questions[currentStep] : null;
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
      // Single select: toggle or pick & clear custom text if same
      const isSame = prev.selectedOptionIndices.length === 1 && prev.selectedOptionIndices[0] === optIdx;
      return {
        ...prev,
        selectedOptionIndices: isSame ? [] : [optIdx]
      };
    });
  };

  const handleCustomTextChange = (q: ExtractedQuestion, value: string) => {
    if (isLocked) return;
    updateAnswer(q.id, (prev) => ({
      selectedOptionIndices: !q.isMultiSelect && value.trim().length > 0 ? [] : prev.selectedOptionIndices,
      customText: value
    }));
  };

  const goNext = () => {
    if (currentStep < totalQuestions) {
      setCurrentStep((s) => Math.min(totalQuestions, s + 1));
    }
  };

  const goPrev = () => {
    if (currentStep > 0) {
      setCurrentStep((s) => Math.max(0, s - 1));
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
        ? formatStructuredAnswers(items, extraComment)
        : extraComment.trim();
    if (!finalPayload) return;

    setSubmittedPayload(finalPayload);
    onSelectOption(finalPayload);
  };

  // Once answered (or historic), hide the wizard/badge so the user's structured Q&A bubble carries the full context cleanly
  if (isHistoric || submittedPayload) {
    return null;
  }

  // Compact one-click button-tabs mode for single questions with 2..5 concise options (e.g. [Да][Нет] or [Вариант 1][Вариант 2][Вариант 3])
  const singleQ = totalQuestions === 1 ? questions[0] : null;
  const isCompactQuickTabs = Boolean(
    singleQ &&
      !singleQ.isMultiSelect &&
      singleQ.options.length >= 2 &&
      singleQ.options.length <= 5 &&
      singleQ.options.every((opt) => opt.title.length <= 48)
  );

  if (isCompactQuickTabs && singleQ) {
    const hasDescriptions = singleQ.options.some((opt) => Boolean(opt.description));
    const handleQuickTabSubmit = (value: string) => {
      const trimmed = value.trim();
      if (isLocked || !onSelectOption || !trimmed) return;
      const payload = formatStructuredAnswers([
        { number: 1, question: singleQ.question, answer: trimmed }
      ]);
      setSubmittedPayload(payload);
      onSelectOption(payload);
    };

    return (
      <div
        data-testid="interactive-question-card"
        className="mt-3 pt-2.5 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-2"
      >
        <div
          data-testid="quick-reply-tabs"
          role="group"
          aria-label={singleQ.question}
          className="flex flex-wrap items-stretch gap-2"
        >
          {singleQ.options.map((opt, idx) => {
            const isPrimary = opt.isRecommended;
            return (
              <button
                key={idx}
                type="button"
                data-testid="interactive-option-btn"
                disabled={isLocked}
                onClick={() => handleQuickTabSubmit(opt.sendValue)}
                title={opt.description ? `${opt.title} — ${opt.description}` : opt.title}
                className={`${
                  hasDescriptions
                    ? 'px-3 py-2 rounded-xl text-left max-w-full sm:max-w-[260px]'
                    : 'px-3.5 py-1.5 rounded-full inline-flex items-center gap-1.5'
                } text-xs transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed ${
                  isPrimary
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs shadow-indigo-500/20'
                    : 'bg-white dark:bg-[#141722] border border-zinc-200/90 dark:border-white/12 hover:border-indigo-400 dark:hover:border-indigo-500/50 hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10 text-zinc-800 dark:text-zinc-100'
                }`}
              >
                <span className="font-semibold inline-flex items-center gap-1">
                  {opt.isRecommended && <Sparkles className="w-3 h-3 shrink-0" />}
                  <span>{opt.title}</span>
                </span>
                {opt.description && (
                  <span
                    className={`block text-[11px] leading-snug mt-0.5 line-clamp-2 ${
                      isPrimary ? 'text-indigo-100' : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {opt.description}
                  </span>
                )}
              </button>
            );
          })}

          {singleQ.allowCustomInput && (
            <button
              type="button"
              data-testid="quick-reply-custom-toggle"
              disabled={isLocked}
              onClick={() => setShowQuickCustomInput((prev) => !prev)}
              className="px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer inline-flex items-center gap-1.5 self-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
            >
              <Edit3 className="w-3 h-3" />
              <span>Свой ответ</span>
            </button>
          )}
        </div>

        {showQuickCustomInput && (
          <div className="flex items-center gap-2 max-w-md">
            <input
              type="text"
              value={quickCustomValue}
              disabled={isLocked}
              autoFocus
              onChange={(e) => setQuickCustomValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleQuickTabSubmit(quickCustomValue);
                }
              }}
              placeholder="Введите свой ответ..."
              data-testid="quick-reply-custom-input"
              className="flex-1 px-3 py-1.5 rounded-xl text-xs bg-white dark:bg-zinc-900/80 border border-zinc-200 dark:border-white/12 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden focus:border-indigo-500"
            />
            <button
              type="button"
              data-testid="quick-reply-custom-send"
              disabled={isLocked || !quickCustomValue.trim()}
              onClick={() => handleQuickTabSubmit(quickCustomValue)}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 text-white text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer disabled:cursor-not-allowed"
            >
              <Send className="w-3 h-3" />
              <span>Отправить</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="interactive-question-card"
      className="mt-3.5 pt-3 border-t border-zinc-200/70 dark:border-zinc-800/70"
    >
      <div className="rounded-2xl border border-zinc-200/90 dark:border-white/10 bg-white dark:bg-[#141722] shadow-[0_2px_14px_-4px_rgba(15,23,42,0.08)] dark:shadow-[0_4px_20px_-4px_rgba(0,0,0,0.4)] overflow-hidden">
        {/* Clean Minimalist Header + Named Pill Tabs (for multi-question wizard: > 1 question) */}
        {!isSingleQuestion && (
          <div className="px-4 pt-3 pb-2.5 border-b border-zinc-100 dark:border-white/[0.06] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <HelpCircle className="w-3.5 h-3.5" />
                </span>
                <span className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                  Агент спрашивает
                </span>
                <span
                  data-testid="wizard-step-label"
                  className="text-xs text-zinc-500 dark:text-zinc-400"
                >
                  {isConfirmationStep
                    ? 'проверка'
                    : `${currentStep + 1} из ${totalQuestions}`}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsCollapsed((v) => !v)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition cursor-pointer"
                title={isCollapsed ? 'Развернуть вопросы' : 'Свернуть вопросы'}
                aria-label={isCollapsed ? 'Развернуть вопросы' : 'Свернуть вопросы'}
              >
                {isCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
              </button>
            </div>

            {/* Named Pill Tabs */}
            {!isCollapsed && (
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Шаги опроса">
                {questions.map((q, idx) => {
                  const hasAns = getEffectiveAnswer(q, answers[q.id]).length > 0;
                  const isCurrent = currentStep === idx;
                  const tabLabel = getShortTabLabel(q, idx);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      data-testid={`wizard-step-dot-${idx}`}
                      onClick={() => setCurrentStep(idx)}
                      title={q.question}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border transition cursor-pointer ${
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
                  className={`px-2.5 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border transition cursor-pointer ${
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
          </div>
        )}

        {/* Step Content */}
        {!isCollapsed && (
        <div className="p-4 space-y-3">
          {!isConfirmationStep && activeQuestion ? (
            <>
              {/* Question Title & Prompt */}
              <div className="space-y-1">
                {activeQuestion.shortTitle && (
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                    <span>{activeQuestion.shortTitle}</span>
                  </div>
                )}
                <h4 className="font-semibold text-xs sm:text-sm text-zinc-900 dark:text-zinc-100 leading-snug">
                  {activeQuestion.question}
                </h4>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {activeQuestion.isMultiSelect
                    ? 'Выберите один или несколько вариантов либо введите свой ответ ниже:'
                    : activeQuestion.options.length > 0
                    ? 'Выберите вариант или введите свой ответ ниже:'
                    : 'Введите свой ответ в поле ниже:'}
                </p>
              </div>

              {/* Options List */}
              {activeQuestion.options.length > 0 && (
                <div className="space-y-1.5">
                  {activeQuestion.options.map((opt, idx) => {
                    const isSelected = Boolean(activeAnswer?.selectedOptionIndices.includes(idx));
                    return (
                      <button
                        key={idx}
                        type="button"
                        data-testid="interactive-option-btn"
                        disabled={isLocked}
                        onClick={() => handleOptionClick(activeQuestion, idx)}
                        className={`group w-full text-left p-2.5 sm:p-3 rounded-xl border transition-all flex items-start gap-2.5 cursor-pointer ${
                          isSelected
                            ? 'border-indigo-500 bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 ring-1 ring-indigo-500/30 shadow-2xs'
                            : 'border-zinc-200/90 dark:border-white/10 bg-white/90 dark:bg-zinc-900/60 hover:bg-white dark:hover:bg-zinc-800/80 hover:border-indigo-400/70'
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {activeQuestion.isMultiSelect ? (
                            isSelected ? (
                              <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                            ) : (
                              <Square className="w-4 h-4 text-zinc-400" />
                            )
                          ) : (
                            <div
                              className={`w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-bold transition-colors ${
                                isSelected
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 group-hover:bg-indigo-500/15 group-hover:text-indigo-600'
                              }`}
                            >
                              {isSelected ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : idx + 1}
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-xs sm:text-sm text-zinc-900 dark:text-zinc-100">
                              {opt.title}
                            </span>
                            {opt.isRecommended && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-300/60 dark:border-emerald-700/60">
                                <Sparkles className="w-2.5 h-2.5" /> Рекомендуется
                              </span>
                            )}
                          </div>
                          {opt.description && (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                              {opt.description}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Built-in Custom Answer Field (ALWAYS available on every question step!) */}
              <div className="pt-1">
                <div className="relative">
                  <MessageSquarePlus className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="wizard-custom-answer-input"
                    value={activeAnswer?.customText || ''}
                    disabled={isLocked}
                    onChange={(e) => handleCustomTextChange(activeQuestion, e.target.value)}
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
                    placeholder="Или введите свой ответ..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-xs sm:text-sm bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-white/10 focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden transition"
                  />
                </div>
              </div>

              {/* Navigation Footer (Direct Submit for 1 question; Stepper + Confirmation for >1 questions) */}
              {isSingleQuestion ? (
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200/60 dark:border-white/10">
                  <button
                    type="button"
                    data-testid="wizard-submit-btn"
                    disabled={isLocked || !getEffectiveAnswer(activeQuestion, activeAnswer)}
                    onClick={handleConfirmSubmit}
                    className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Отправить</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/60 dark:border-white/10">
                  <button
                    type="button"
                    data-testid="wizard-prev-btn"
                    onClick={goPrev}
                    disabled={currentStep === 0}
                    className="px-3 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 transition cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Назад</span>
                  </button>

                  <div className="flex items-center gap-2">
                    {!getEffectiveAnswer(activeQuestion, activeAnswer) && (
                      <button
                        type="button"
                        onClick={goNext}
                        className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition cursor-pointer"
                      >
                        Пропустить
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="wizard-next-btn"
                      onClick={goNext}
                      className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                    >
                      <span>{currentStep === totalQuestions - 1 ? 'К подтверждению' : 'Далее'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* FINAL STEP: Confirmation & Summary ("Проверьте ответы") */
            <div className="space-y-3" data-testid="wizard-confirmation-step">
              <h4 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                Проверьте ответы
              </h4>

              <div className="space-y-2">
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

              {/* Optional extra comment */}
              <div>
                <input
                  type="text"
                  data-testid="wizard-extra-comment-input"
                  value={extraComment}
                  onChange={(e) => setExtraComment(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && (answeredCount > 0 || extraComment.trim())) {
                      e.preventDefault();
                      handleConfirmSubmit();
                    }
                  }}
                  placeholder="Дополнительный комментарий (необязательно)..."
                  className="w-full px-3 py-2 rounded-xl text-xs bg-zinc-50/70 dark:bg-zinc-950/70 border border-zinc-200 dark:border-white/10 focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden"
                />
              </div>

              {/* Confirmation Footer */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-white/[0.06]">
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
                  disabled={isLocked || (answeredCount === 0 && !extraComment.trim())}
                  onClick={handleConfirmSubmit}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Отправить ответы</span>
                </button>
              </div>
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
};
