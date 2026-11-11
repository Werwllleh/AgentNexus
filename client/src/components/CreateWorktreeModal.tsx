import React, { useState } from 'react';
import { GitBranch, X, Plus, Sparkles, FolderGit2 } from 'lucide-react';

interface CreateWorktreeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: { branchName: string; title: string }) => Promise<void>;
  projectName?: string;
}

export const CreateWorktreeModal: React.FC<CreateWorktreeModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  projectName
}) => {
  const [branchName, setBranchName] = useState(() => `task/feature-${Date.now().toString(36)}`);
  const [title, setTitle] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanBranch = branchName.trim();
    if (!cleanBranch) {
      setError('Укажите имя ветки');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        branchName: cleanBranch,
        title: title.trim() || `Ветка ${cleanBranch}`
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Ошибка создания Git Worktree');
    } finally {
      setIsSubmitting(false);
    }
  };

  const setPrefix = (prefix: string) => {
    const currentBase = branchName.replace(/^(feature\/|bugfix\/|refactor\/|task\/)/, '');
    setBranchName(`${prefix}${currentBase}`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl p-6 text-zinc-800 dark:text-zinc-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Decorative Top Accent */}
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-500 to-indigo-500" />

        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-zinc-100 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <GitBranch className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold leading-tight">Новый Git Worktree</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Изолированная ветка для {projectName || 'проекта'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="p-3 text-xs rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1.5">
              Имя Git-ветки
            </label>
            <div className="relative">
              <input
                type="text"
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="task/feature-name"
                className="w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-all"
                autoFocus
              />
            </div>
            {/* Quick prefix chips */}
            <div className="flex items-center gap-1.5 mt-2">
              <span className="text-[11px] text-zinc-400">Префиксы:</span>
              {['task/', 'feature/', 'bugfix/', 'refactor/'].map((pref) => (
                <button
                  key={pref}
                  type="button"
                  onClick={() => setPrefix(pref)}
                  className="px-2 py-0.5 text-[11px] font-mono rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                >
                  {pref}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1.5">
              Заголовок диалога (опционально)
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Например: Рефакторинг шапки или Новая фича"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-all"
            />
          </div>

          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-100 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">Как это работает:</span>
            {' '}Агент будет запущен в отдельной папке <code>.worktrees/...</code>. Изменения не попадут в основную ветку, пока вы явно не нажмете кнопку <b>«Слить в main»</b>.
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-medium rounded-xl text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-500/20 disabled:opacity-50 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {isSubmitting ? 'Создание...' : 'Создать Worktree'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
