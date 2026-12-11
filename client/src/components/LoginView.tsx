import React, { useState, useEffect, useRef } from 'react';
import {
  Lock,
  User,
  Eye,
  EyeOff,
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
import { BrandOrbitalLogo } from './BrandOrbitalLogo.tsx';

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

  const isDark = theme === 'dark';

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
    <div
      data-testid="login-screen"
      data-theme={theme}
      className="fixed inset-0 w-full h-full overflow-y-auto pt-safe pb-safe flex items-center justify-center p-4 sm:p-6 font-sans text-slate-900 dark:text-slate-100 transition-colors duration-300"
      style={{
        background: isDark
          ? 'radial-gradient(ellipse 80% 55% at 50% 18%, rgba(30, 58, 138, 0.28) 0%, rgba(11, 15, 25, 0.96) 52%, #070A12 100%)'
          : 'radial-gradient(ellipse 65% 42% at 44% 16%, rgba(56, 189, 248, 0.14) 0%, rgba(56, 189, 248, 0) 70%), radial-gradient(ellipse 55% 38% at 60% 20%, rgba(251, 146, 60, 0.10) 0%, rgba(251, 146, 60, 0) 70%), linear-gradient(180deg, #F8FAFC 0%, #F1F5F9 100%)',
      }}
    >
      {/* Theme toggle in top right */}
      <button
        type="button"
        data-testid="login-theme-toggle"
        onClick={onToggleTheme}
        className="fixed top-[max(1rem,env(safe-area-inset-top))] right-4 p-2.5 rounded-xl bg-white/85 dark:bg-white/[0.06] hover:bg-white dark:hover:bg-white/[0.12] border border-slate-200/90 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white backdrop-blur-md transition shadow-sm dark:shadow-lg z-20 cursor-pointer"
        title={isDark ? 'Переключить на светлую тему' : 'Переключить на темную тему'}
        aria-label={isDark ? 'Переключить на светлую тему' : 'Переключить на темную тему'}
      >
        {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
      </button>

      {/* Ambient cyan + amber cosmic glow halos (dark theme only — light theme uses crisp pastel gradients above) */}
      {isDark && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed top-[14%] left-1/2 -translate-x-1/2 w-[540px] max-w-[95vw] h-[340px] rounded-full blur-[130px] opacity-60"
            style={{
              background:
                'radial-gradient(circle at 42% 50%, rgba(56, 189, 248, 0.24), rgba(99, 102, 241, 0.14) 48%, rgba(251, 146, 60, 0.18) 82%, rgba(11, 15, 25, 0) 100%)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none fixed bottom-0 right-1/4 w-[380px] max-w-[85vw] h-[280px] rounded-full blur-[120px] opacity-35"
            style={{
              background: 'radial-gradient(circle, rgba(251, 146, 60, 0.22), rgba(11, 15, 25, 0) 72%)',
            }}
          />
        </>
      )}

      <div className="w-full max-w-[420px] relative z-10 my-auto flex flex-col items-center">
        {/* Hero Brand Header */}
        <div className="flex flex-col items-center text-center mb-6 sm:mb-7" data-testid="login-brand-hero">
          <BrandOrbitalLogo
            variant="hero"
            size="xl"
            animated
            className="mb-3 sm:mb-4"
            alt="AgentNexus Studio"
          />
          <h1
            className="text-3xl sm:text-[34px] font-bold tracking-tight text-slate-900 dark:text-white leading-none transition-colors"
            style={{
              textShadow: isDark
                ? '0 0 28px rgba(56, 189, 248, 0.42), 0 0 8px rgba(255, 255, 255, 0.28)'
                : '0 2px 18px rgba(56, 189, 248, 0.18)',
            }}
          >
            AgentNexus
          </h1>
          <p className="mt-2.5 text-[11px] sm:text-xs font-medium uppercase tracking-[0.26em] text-slate-500 dark:text-slate-400/90">
            MULTI-AGENT DEVELOPMENT STUDIO
          </p>
        </div>

        {/* Adaptive Glassmorphism Auth Card */}
        <div
          data-testid="login-card"
          className="w-full rounded-2xl bg-white/85 dark:bg-[#0E1424]/80 backdrop-blur-xl border border-slate-200/90 dark:border-white/[0.09] p-5 sm:p-7 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.12)] dark:shadow-[0_24px_70px_-15px_rgba(0,0,0,0.85),0_0_0_1px_rgba(56,189,248,0.06)] transition-colors duration-300"
        >
          {/* Auth Method Switcher */}
          {botInfo?.configured !== false && (
            <div
              data-testid="login-method-tabs"
              className="grid grid-cols-2 gap-1 p-1 mb-5 rounded-xl bg-slate-100/90 dark:bg-[#070B14]/80 border border-slate-200/80 dark:border-white/[0.07]"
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
                    ? 'bg-white dark:bg-white/[0.1] text-slate-900 dark:text-white shadow-xs border border-slate-200/70 dark:border-white/[0.08]'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
                }`}
              >
                <Send className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400" />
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
                    ? 'bg-white dark:bg-white/[0.1] text-slate-900 dark:text-white shadow-xs border border-slate-200/70 dark:border-white/[0.08]'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                <span>Пароль</span>
              </button>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="mb-5 p-3 rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-200 text-xs flex flex-col gap-2 leading-relaxed">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 dark:text-rose-400 mt-0.5" />
                <span>{error}</span>
              </div>
              {needsBotStart && botUsername && (
                <a
                  href={`https://t.me/${botUsername}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs transition"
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
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1.5 uppercase tracking-wider">
                      Telegram Username
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500 font-mono text-sm">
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
                        className="w-full pl-8 pr-4 py-2.5 bg-slate-50/90 dark:bg-[#070B14]/80 border border-slate-200 dark:border-white/[0.09] focus:border-sky-500 dark:focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 text-slate-900 dark:text-white text-sm rounded-xl focus:outline-none transition placeholder:text-slate-400 dark:placeholder:text-slate-600 font-mono"
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Бот {botUsername ? `@${botUsername}` : 'Telegram'} пришлёт одноразовый 6-значный код входа.
                    </p>
                  </div>

                  <button
                    type="submit"
                    data-testid="request-otp-btn"
                    disabled={loading || !tgUsername.trim()}
                    className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 disabled:from-slate-200 disabled:to-slate-200 dark:disabled:from-slate-800 dark:disabled:to-slate-800 disabled:text-slate-400 dark:disabled:text-slate-500 text-white font-semibold text-sm shadow-[0_10px_25px_-6px_rgba(56,189,248,0.45)] disabled:shadow-none transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <BrandOrbitalLogo variant="loader" size="xs" animated />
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
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/12 border border-emerald-200 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-200 text-xs flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                    <div>
                      <div className="font-medium">{otpHint}</div>
                      <div className="text-[11px] opacity-80 mt-0.5 font-mono">
                        Аккаунт: @{tgUsername.trim().replace(/^@+/, '')}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1.5 uppercase tracking-wider">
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
                      className="w-full px-4 py-3 text-center tracking-[0.45em] text-xl font-bold bg-slate-50/90 dark:bg-[#070B14]/80 border border-slate-200 dark:border-white/[0.09] focus:border-sky-500 dark:focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 text-slate-900 dark:text-white rounded-xl focus:outline-none transition font-mono"
                    />
                  </div>

                  <button
                    type="submit"
                    data-testid="verify-otp-btn"
                    disabled={loading || otpCode.length !== 6}
                    className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-500 via-indigo-500 to-blue-600 hover:from-sky-400 hover:via-indigo-400 hover:to-blue-500 disabled:from-slate-200 disabled:via-slate-200 disabled:to-slate-200 dark:disabled:from-slate-800 dark:disabled:via-slate-800 dark:disabled:to-slate-800 disabled:text-slate-400 dark:disabled:text-slate-500 text-white font-semibold text-sm shadow-[0_10px_25px_-6px_rgba(56,189,248,0.45)] disabled:shadow-none transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <BrandOrbitalLogo variant="loader" size="xs" animated />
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
                      className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer transition"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Другой @username</span>
                    </button>
                    <button
                      type="button"
                      disabled={cooldownSec > 0 || loading}
                      onClick={() => handleRequestOtp()}
                      className="text-sky-600 dark:text-sky-400 hover:text-sky-500 dark:hover:text-sky-300 hover:underline disabled:text-slate-400 dark:disabled:text-slate-500 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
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
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1.5 uppercase tracking-wider">
                  Логин
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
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
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50/90 dark:bg-[#070B14]/80 border border-slate-200 dark:border-white/[0.09] focus:border-sky-500 dark:focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 text-slate-900 dark:text-white text-sm rounded-xl focus:outline-none transition placeholder:text-slate-400 dark:placeholder:text-slate-600 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1.5 uppercase tracking-wider">
                  Пароль
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    data-testid="login-password-input"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Введите пароль..."
                    required
                    className="w-full pl-10 pr-10 py-2.5 bg-slate-50/90 dark:bg-[#070B14]/80 border border-slate-200 dark:border-white/[0.09] focus:border-sky-500 dark:focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 text-slate-900 dark:text-white text-sm rounded-xl focus:outline-none transition placeholder:text-slate-400 dark:placeholder:text-slate-600 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 transition cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                data-testid="login-submit-btn"
                disabled={loading || !loginInput.trim() || !passwordInput}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-500 via-indigo-500 to-blue-600 hover:from-sky-400 hover:via-indigo-400 hover:to-blue-500 disabled:from-slate-200 disabled:via-slate-200 disabled:to-slate-200 dark:disabled:from-slate-800 dark:disabled:via-slate-800 dark:disabled:to-slate-800 disabled:text-slate-400 dark:disabled:text-slate-500 text-white font-semibold text-sm shadow-[0_10px_25px_-6px_rgba(56,189,248,0.45)] disabled:shadow-none transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed mt-2"
              >
                {loading ? (
                  <>
                    <BrandOrbitalLogo variant="loader" size="xs" animated />
                    <span>Проверка доступа...</span>
                  </>
                ) : (
                  <span>Войти в систему</span>
                )}
              </button>
            </form>
          )}

          {/* Footer Notice */}
          <div className="mt-6 pt-4 border-t border-slate-200/80 dark:border-white/[0.07] text-center">
            <p className="text-[11px] text-slate-500 dark:text-slate-400/80 leading-relaxed font-mono">
              Доступ участникам выдаётся по приглашению в Telegram.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
