// Notification Service for AgentNexus

export interface NotificationSettings {
  enabled: boolean;
  onTurnDone: boolean;
  onQuestion: boolean;
  soundEnabled: boolean;
}

const SETTINGS_KEY = 'pm_notification_settings';

const DEFAULT_SETTINGS: NotificationSettings = {
  enabled: true,
  onTurnDone: true,
  onQuestion: true,
  soundEnabled: true,
};

let swRegistration: ServiceWorkerRegistration | null = null;

/**
 * Initialize Service Worker for background push and notification click handling
 */
export async function initServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    swRegistration = reg;
    return reg;
  } catch (err) {
    console.warn('[Notifications] ServiceWorker registration failed:', err);
    return null;
  }
}

/**
 * Load saved notification settings
 */
export function getNotificationSettings(): NotificationSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/**
 * Save notification settings
 */
export function saveNotificationSettings(settings: NotificationSettings) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (err) {
    console.warn('[Notifications] Failed to save settings:', err);
  }
}

/**
 * Check current browser permission state
 */
export function getPermissionState(): NotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  return Notification.permission;
}

/**
 * Request notification permission from the user
 */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      const current = getNotificationSettings();
      saveNotificationSettings({ ...current, enabled: true });
    }
    return perm;
  } catch (err) {
    console.warn('[Notifications] Error requesting permission:', err);
    return 'denied';
  }
}

/**
 * Play gentle notification chime via Web Audio API (no external asset needed)
 */
export function playNotificationChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    // First note: F#5 (739.99 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(739.99, now);
    gain1.gain.setValueAtTime(0.12, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.3);

    // Second note: B5 (987.77 Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(987.77, now + 0.1);
    gain2.gain.setValueAtTime(0.15, now + 0.1);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.1);
    osc2.stop(now + 0.5);
  } catch (err) {
    // Audio might be blocked by browser user gesture policy
  }
}

/**
 * Send an OS/Browser notification
 */
export async function sendNotification(
  title: string,
  options: {
    body?: string;
    tag?: string;
    url?: string;
    sound?: boolean;
  } = {}
) {
  const settings = getNotificationSettings();
  if (!settings.enabled) return;

  // Sound cue
  if (options.sound !== false && settings.soundEnabled) {
    playNotificationChime();
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return;
  }

  if (Notification.permission !== 'granted') {
    return;
  }

  const notificationOptions: NotificationOptions = {
    body: options.body || '',
    tag: options.tag || 'agentnexus-notice',
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    data: { url: options.url || '/' }
  };

  try {
    if (swRegistration && 'showNotification' in swRegistration) {
      await swRegistration.showNotification(title, notificationOptions);
    } else {
      new Notification(title, notificationOptions);
    }
  } catch (err) {
    console.warn('[Notifications] Error displaying notification:', err);
  }
}

/**
 * Trigger notification on agent turn completion
 */
export function notifyAgentTurnDone(params: {
  projectName?: string;
  conversationTitle?: string;
  snippet?: string;
}) {
  const settings = getNotificationSettings();
  if (!settings.enabled || !settings.onTurnDone) return;

  const projectPart = params.projectName ? `[${params.projectName}] ` : '';
  const title = `✓ ${projectPart}Задача завершена`;
  const body = params.snippet
    ? params.snippet.slice(0, 150)
    : params.conversationTitle || 'Агент завершил выполнение шагов';

  sendNotification(title, {
    body,
    tag: 'agent-turn-done'
  });
}

/**
 * Trigger notification on interactive question / user prompt needed
 */
export function notifyAgentQuestion(params: {
  projectName?: string;
  questionText?: string;
}) {
  const settings = getNotificationSettings();
  if (!settings.enabled || !settings.onQuestion) return;

  const projectPart = params.projectName ? `[${params.projectName}] ` : '';
  const title = `❓ ${projectPart}Требуется ответ`;
  const body = params.questionText
    ? params.questionText.slice(0, 150)
    : 'Агент ожидает вашего ответа или подтверждения';

  sendNotification(title, {
    body,
    tag: 'agent-question'
  });
}
