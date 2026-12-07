import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  Lock,
  User,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  Sun,
  Moon,
  Send,
  KeyRound,
  ArrowLeft,
  ExternalLink,
  CheckCircle2
} from 'lucide-react';
import {
  login,
  fetchTelegramBotInfo,
  requestTelegramCode,
  verifyTelegramCode
} from '../services/api.ts';
import { Theme } from '../services/theme.ts';
import { BotInfo } from '../types.ts';

interface LoginViewProps {
  onSuccess: () => void;
  theme: Theme;
  onToggleTheme: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ onSuccess, theme, onToggleTheme }) => {
  const [authTab, setAuthTab] = useState<'telegram' | 'password'>('telegram');
  const [botInfo, setBotInfo] = useState<BotInfo | null>(null);

  // Telegram OTP state
  const [tgUsername, setTgUsername] = useState('');
  const [otpStep, setOtpStep] = useState<'username' | 'code'>('username');
  const [otpCode, setOtpCode] = useState('');
  const [otpHint, setOtpHint] = useState<string | null>(null);
  const [needsBotStart, setNeedsBotStart] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const codeInputRef = useRef<HTMLInputElement>(null);

  // SuperAdmin Password state
  const [loginInput, setLoginInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchTelegramBotInfo().then((info) => {
      setBotInfo(info);
      if (!info.configured) {
        setAuthTab('password');
      }
    });
  }, []);

  // Pre-warm network connection when returning to Safari/browser from Telegram app
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetch('/api/health', { cache: 'no-store' }).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [cooldownSec]);

  const handleRequestOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = tgUsername.trim().replace(/^@+/, '');
    if (!clean || loading) return;

    setLoading(true);
    setError(null);
    setNeedsBotStart(false);

    try {
      const res = await requestTelegramCode(clean);
      setOtpStep('code');
      setOtpCode('');
      setOtpHint(res.message || 'Код отправлен в Telegram');
      setCooldownSec(res.cooldownSec || 45);
      setTimeout(() => codeInputRef.current?.focus(), 60);
    } catch (err: any) {
      setError(err.message || 'Не удалось отправить код');
      if (err.needsBotStart) {
        setNeedsBotStart(true);
      }
      if (err.retryAfterSec) {
        setCooldownSec(err.retryAfterSec);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tgUsername.trim().replace(/^@+/, '');
    const code = otpCode.replace(/\s+/g, '').trim();
    if (!clean || code.length !== 6 || loading) return;

    setLoading(true);
    setError(null);

    try {
      await verifyTelegramCode(clean, code);
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Неверный код подтверждения');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginInput.trim() || !passwordInput || loading) return;

    setLoading(true);
    setError(null);

    try {
      await login(loginInput.trim(), passwordInput);
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Ошибка авторизации');
    } finally {
      setLoading(false);
    }
  };

  const botUsername = botInfo?.username || null;

  return (
    <div className="fixed inset-0 w-full h-full overflow-y-auto pt-safe pb-safe bg-zinc-50 dark:bg-zinc-950 flex items-center justify-center p-4 font-sans transition-colors duration-200">
      {/* Theme toggle in top right */}
      <button
        type="button"
        onClick={onToggleTheme}
        className="fixed top-[max(1rem,env(safe-area-inset-top))] right-4 p-2 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition shadow-sm z-20 cursor-pointer"
        title={theme === 'dark' ? 'Переключить на светлую тему' : 'Переключить на темную тему'}
      >
        {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
      </button>

      {/* Background ambient glow */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-indigo-500/10 blur-[120px] rounded-full pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/3 w-[400px] h-[400px] bg-purple-500/10 blur-[100px] rounded-full pointer-events-none" />

      <div className="max-w-md w-full relative z-10">
        <div className="bg-white/90 dark:bg-zinc-900/80 backdrop-blur-xl border border-zinc-200 dark:border-zinc-800/80 rounded-2xl p-6 sm:p-8 shadow-2xl shadow-zinc-950/10 dark:shadow-black/80 transition-colors">
          {/* Header */}
          <div className="text-center mb-6">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-indigo-500 to-purple-600 flex items-center justify-center mx-auto mb-4 shadow-lg shadow-indigo-500/20 text-white">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 tracking-tight flex items-center justify-center gap-2">
              AgentNexus
              <span className="text-[10px] font-mono font-medium px-2 py-0.5 rounded-full bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20 dark:border-indigo-500/30">
                STUDIO
              </span>
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono">
              Вход в мульти-агентную студию разработки
            </p>
          </div>

          {/* Auth Method Switcher */}
          {botInfo?.configured !== false && (
            <div
              data-testid="login-method-tabs"
              className="grid grid-cols-2 gap-1 p-1 mb-5 rounded-xl bg-zinc-100 dark:bg-zinc-950/70 border border-zinc-200/80 dark:border-zinc-800"
            >
              <button
                type="button"
                data-testid="login-tab-telegram"
                onClick={() => {
                  setAuthTab('telegram');
                  setError(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  authTab === 'telegram'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                <Send className="w-3.5 h-3.5 text-sky-500" />
                <span>Telegram</span>
              </button>
              <button
                type="button"
                data-testid="login-tab-password"
                onClick={() => {
                  setAuthTab('password');
                  setError(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  authTab === 'password'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                <span>Пароль</span>
              </button>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="mb-5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-300 text-xs flex flex-col gap-2 leading-relaxed">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 dark:text-rose-400 mt-0.5" />
                <span>{error}</span>
              </div>
              {needsBotStart && botUsername && (
                <a
                  href={`https://t.me/${botUsername}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium text-xs transition"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Открыть @{botUsername} и нажать Start</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* TAB 1: Telegram OTP Login */}
          {authTab === 'telegram' && (
            <div data-testid="telegram-login-panel">
              {otpStep === 'username' ? (
                <form onSubmit={handleRequestOtp} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5 uppercase tracking-wider">
                      Telegram Username
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-zinc-400 dark:text-zinc-500 font-mono text-sm">
                        @
                      </div>
                      <input
                        type="text"
                        data-testid="telegram-username-input"
                        value={tgUsername}
                        onChange={(e) => setTgUsername(e.target.value)}
                        placeholder="username"
                        autoFocus
                        required
                        className="w-full pl-8 pr-4 py-2.5 bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 focus:border-sky-500 text-zinc-900 dark:text-zinc-100 text-sm rounded-xl focus:outline-none transition placeholder:text-zinc-400 dark:placeholder:text-zinc-600 font-mono"
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                      Бот {botUsername ? `@${botUsername}` : 'Telegram'} пришлёт одноразовый 6-значный код входа.
                    </p>
                  </div>

                  <button
                    type="submit"
                    data-testid="request-otp-btn"
                    disabled={loading || !tgUsername.trim()}
                    className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 dark:disabled:text-zinc-600 text-white font-medium text-sm shadow-lg shadow-sky-600/20 transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Отправка кода...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>Получить код в Telegram</span>
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-medium">{otpHint}</div>
                      <div className="text-[11px] opacity-80 mt-0.5 font-mono">
                        Аккаунт: @{tgUsername.trim().replace(/^@+/, '')}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5 uppercase tracking-wider">
                      6-значный код из Telegram
                    </label>
                    <input
                      ref={codeInputRef}
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      data-testid="telegram-otp-input"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      required
                      className="w-full px-4 py-3 text-center tracking-[0.45em] text-xl font-bold bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 rounded-xl focus:outline-none transition font-mono"
                    />
                  </div>

                  <button
                    type="submit"
                    data-testid="verify-otp-btn"
                    disabled={loading || otpCode.length !== 6}
                    className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 dark:disabled:text-zinc-600 text-white font-medium text-sm shadow-lg shadow-indigo-600/20 transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Проверка кода...</span>
                      </>
                    ) : (
                      <span>Подтвердить и войти</span>
                    )}
                  </button>

                  <div className="flex items-center justify-between text-xs pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOtpStep('username');
                        setOtpCode('');
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Другой @username</span>
                    </button>
                    <button
                      type="button"
                      disabled={cooldownSec > 0 || loading}
                      onClick={() => handleRequestOtp()}
                      className="text-sky-600 dark:text-sky-400 hover:underline disabled:text-zinc-400 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
                    >
                      {cooldownSec > 0 ? `Повтор через ${cooldownSec}с` : 'Отправить снова'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* TAB 2: SuperAdmin Password Login */}
          {authTab === 'password' && (
            <form onSubmit={handlePasswordSubmit} className="space-y-4" data-testid="password-login-form">
              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5 uppercase tracking-wider">
                  Логин
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-zinc-400 dark:text-zinc-500">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    data-testid="login-username-input"
                    value={loginInput}
                    onChange={(e) => setLoginInput(e.target.value)}
                    placeholder="Введите логин..."
                    autoFocus
                    required
                    className="w-full pl-10 pr-4 py-2.5 bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 focus:border-indigo-500 dark:focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 text-sm rounded-xl focus:outline-none transition placeholder:text-zinc-400 dark:placeholder:text-zinc-600 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5 uppercase tracking-wider">
                  Пароль
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-zinc-400 dark:text-zinc-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    data-testid="login-password-input"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Введите пароль..."
                    required
                    className="w-full pl-10 pr-10 py-2.5 bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 focus:border-indigo-500 dark:focus:border-indigo-500 text-zinc-900 dark:text-zinc-100 text-sm rounded-xl focus:outline-none transition placeholder:text-zinc-400 dark:placeholder:text-zinc-600 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300 transition cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                data-testid="login-submit-btn"
                disabled={loading || !loginInput.trim() || !passwordInput}
                className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 dark:disabled:text-zinc-600 text-white font-medium text-sm shadow-lg shadow-indigo-600/20 transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed mt-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Проверка доступа...</span>
                  </>
                ) : (
                  <span>Войти в систему</span>
                )}
              </button>
            </form>
          )}

          {/* Footer Notice */}
          <div className="mt-7 pt-5 border-t border-zinc-100 dark:border-zinc-800/60 text-center">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-500 leading-relaxed font-mono">
              Доступ участникам выдаётся по приглашению в Telegram.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
