import React, { useState, useMemo } from 'react';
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
  ClipboardCheck,
  MessageSquarePlus
} from 'lucide-react';
import { ExtractedQuestion } from '../services/interactiveQuestions.ts';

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

  const totalQuestions = questions?.length || 0;
  const isConfirmationStep = currentStep >= totalQuestions;
  const isLocked = disabled || isStreaming || isHistoric || Boolean(submittedPayload);

  const answeredCount = useMemo(() => {
    if (!questions) return 0;
    return questions.filter((q) => getEffectiveAnswer(q, answers[q.id]).length > 0).length;
  }, [questions, answers]);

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

    const lines: string[] = [];
    if (totalQuestions === 1) {
      const q = questions[0];
      const val = getEffectiveAnswer(q, answers[q.id]);
      if (val) lines.push(val);
    } else {
      questions.forEach((q, idx) => {
        const val = getEffectiveAnswer(q, answers[q.id]);
        if (val) {
          lines.push(q.shortTitle ? `${idx + 1}. ${q.shortTitle}: ${val}` : `${idx + 1}. ${val}`);
        }
      });
    }

    if (extraComment.trim()) {
      lines.push(lines.length > 0 ? `\nДополнительно: ${extraComment.trim()}` : extraComment.trim());
    }

    const finalPayload = lines.join('\n').trim();
    if (!finalPayload) return;

    setSubmittedPayload(finalPayload);
    onSelectOption(finalPayload);
  };

  // Compact 1-line submitted / historic badge (never duplicates the user's answer message)
  if (isHistoric || submittedPayload) {
    return (
      <div
        data-testid="interactive-question-card"
        className="mt-3 pt-2.5 border-t border-zinc-200/70 dark:border-zinc-800/70"
      >
        <div
          data-testid="wizard-submitted-badge"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/80 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-500/20 text-xs font-medium text-emerald-700 dark:text-emerald-300"
        >
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{submittedPayload ? 'Ответы отправлены' : 'Ответы отправлены'}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="interactive-question-card"
      className="mt-3.5 pt-3.5 border-t border-zinc-200/80 dark:border-zinc-800/80"
    >
      <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-500/30 bg-gradient-to-b from-indigo-50/70 via-white to-purple-50/30 dark:from-[#13172a] dark:via-[#10131f] dark:to-[#131526] shadow-sm overflow-hidden">
        {/* Top Progress Header & Stepper Pills */}
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-indigo-200/60 dark:border-white/10 bg-white/70 dark:bg-white/[0.02] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              {isConfirmationStep ? (
                <ClipboardCheck className="w-3.5 h-3.5" />
              ) : (
                <HelpCircle className="w-3.5 h-3.5" />
              )}
            </div>
            <span
              data-testid="wizard-step-label"
              className="text-xs font-semibold text-zinc-900 dark:text-zinc-100"
            >
              {isConfirmationStep
                ? 'Подтверждение ответов'
                : `Вопрос ${currentStep + 1} из ${totalQuestions}`}
            </span>
            <span className="text-[10.5px] font-mono text-zinc-400 dark:text-zinc-500 hidden sm:inline">
              · ответов: {answeredCount}/{totalQuestions}
            </span>
          </div>

          {/* Clickable Step Indicators */}
          <div className="flex items-center gap-1" role="tablist" aria-label="Шаги опроса">
            {questions.map((q, idx) => {
              const hasAns = getEffectiveAnswer(q, answers[q.id]).length > 0;
              const isCurrent = currentStep === idx;
              return (
                <button
                  key={q.id}
                  type="button"
                  data-testid={`wizard-step-dot-${idx}`}
                  onClick={() => setCurrentStep(idx)}
                  title={q.shortTitle || `Вопрос ${idx + 1}`}
                  className={`h-6 min-w-6 px-1.5 rounded-md text-[11px] font-mono font-semibold flex items-center justify-center transition cursor-pointer ${
                    isCurrent
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : hasAns
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                      : 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {hasAns && !isCurrent ? <Check className="w-3 h-3 stroke-[2.5]" /> : idx + 1}
                </button>
              );
            })}
            <button
              type="button"
              data-testid="wizard-step-dot-confirm"
              onClick={() => setCurrentStep(totalQuestions)}
              title="Подтверждение и отправка"
              className={`h-6 px-2 rounded-md text-[10.5px] font-semibold flex items-center gap-1 transition cursor-pointer ${
                isConfirmationStep
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              <Check className="w-3 h-3" />
              <span className="hidden sm:inline">Итог</span>
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-1 w-full bg-zinc-200/70 dark:bg-zinc-800/80">
          <div
            className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-all duration-200"
            style={{
              width: `${Math.round(((currentStep + (isConfirmationStep ? 0 : 1)) / (totalQuestions + 1)) * 100)}%`
            }}
          />
        </div>

        {/* Step Content */}
        <div className="p-3.5 sm:p-4 space-y-3">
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
                        goNext();
                      }
                    }}
                    placeholder="Или введите свой ответ..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-xs sm:text-sm bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-white/10 focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden transition"
                  />
                </div>
              </div>

              {/* Navigation Footer */}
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
            </>
          ) : (
            /* FINAL STEP: Confirmation & Summary */
            <div className="space-y-3" data-testid="wizard-confirmation-step">
              <div>
                <h4 className="font-semibold text-xs sm:text-sm text-zinc-900 dark:text-zinc-100">
                  Проверьте ваши ответы перед отправкой
                </h4>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Нажмите на любой пункт, чтобы изменить ответ, или отправьте всё сразу.
                </p>
              </div>

              <div className="space-y-1.5">
                {questions.map((q, idx) => {
                  const val = getEffectiveAnswer(q, answers[q.id]);
                  return (
                    <div
                      key={q.id}
                      onClick={() => setCurrentStep(idx)}
                      className="p-2.5 rounded-xl bg-white/90 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 hover:border-indigo-400/70 transition flex items-start justify-between gap-2.5 cursor-pointer group"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 truncate">
                          {idx + 1}. {q.shortTitle || q.question}
                        </div>
                        <div
                          className={`text-xs font-semibold ${
                            val
                              ? 'text-zinc-900 dark:text-zinc-100'
                              : 'text-zinc-400 dark:text-zinc-500 italic font-normal'
                          }`}
                        >
                          {val || 'Не указано (пропущено)'}
                        </div>
                      </div>
                      <span className="text-[10.5px] text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 shrink-0 opacity-75 group-hover:opacity-100">
                        <Edit3 className="w-3 h-3" />
                        <span className="hidden sm:inline">Изменить</span>
                      </span>
                    </div>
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
                  className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-zinc-950/70 border border-zinc-200 dark:border-white/10 focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden"
                />
              </div>

              {/* Confirmation Footer */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/60 dark:border-white/10">
                <button
                  type="button"
                  data-testid="wizard-prev-btn"
                  onClick={goPrev}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 transition cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Назад</span>
                </button>

                <button
                  type="button"
                  data-testid="wizard-submit-answers-btn"
                  disabled={isLocked || (answeredCount === 0 && !extraComment.trim())}
                  onClick={handleConfirmSubmit}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Отправить ответы ({answeredCount}/{totalQuestions})</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
