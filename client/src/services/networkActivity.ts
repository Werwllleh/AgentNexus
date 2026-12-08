import { useEffect, useState } from 'react';

export interface NetworkActivityState {
  activeCount: number;
  isLoading: boolean;
  isSlow: boolean;
  label: string;
}

type Listener = (state: NetworkActivityState) => void;

const SILENT_POLL_PATTERNS = [
  /\/api\/system\/metrics(?:\?|$)/,
  /\/api\/system\/usage(?:\?|$)/,
  /\/api\/system\/version(?:\?|$)/,
  /\/api\/system\/dev-ports(?:\?|$)/,
  /\/api\/system\/update-status(?:\?|$)/,
  /\/api\/jokes(?:\?|$)/,
  /\/api\/health(?:\?|$)/
];

const MAX_TRACKED_MS = 25_000;

function isSilentBackgroundRequest(url: string, method?: string): boolean {
  if (method && method.toUpperCase() !== 'GET') return false;
  if (url.includes('refresh=true') || url.includes('force=true')) return false;
  return SILENT_POLL_PATTERNS.some((re) => re.test(url));
}

function getHumanLoadingLabel(url: string, method?: string): string {
  const m = (method || 'GET').toUpperCase();
  if (m !== 'GET') {
    if (url.includes('/upload')) return 'Загрузка файлов...';
    if (url.includes('/prompt')) return 'Отправка запроса...';
    if (url.includes('/git/')) return 'Операция Git...';
    if (url.includes('/admin/')) return 'Сохранение настроек...';
    return 'Сохранение...';
  }
  if (url.includes('/api/conversations/') && !url.includes('/queue')) return 'Загрузка диалога...';
  if (url.includes('/api/conversations')) return 'Загрузка сессий...';
  if (url.includes('/api/projects/') && url.includes('/conversations')) return 'Загрузка сессий...';
  if (url.includes('/api/projects')) return 'Загрузка проектов...';
  if (url.includes('/api/admin/')) return 'Загрузка админ-панели...';
  if (url.includes('/api/fs/')) return 'Загрузка файлов...';
  if (url.includes('/api/engines')) return 'Обновление моделей...';
  if (url.includes('/api/profile') || url.includes('/api/auth/')) return 'Загрузка профиля...';
  if (url.includes('/api/git/')) return 'Проверка Git...';
  return 'Загрузка данных...';
}

class NetworkActivityTracker {
  private activeRequests = new Map<number, { label: string; timeout: ReturnType<typeof setTimeout> }>();
  private nextId = 1;
  private listeners = new Set<Listener>();

  private showTimer: ReturnType<typeof setTimeout> | null = null;
  private slowTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private shownAt = 0;

  private state: NetworkActivityState = {
    activeCount: 0,
    isLoading: false,
    isSlow: false,
    label: 'Загрузка данных...'
  };

  private emit() {
    const snapshot = { ...this.state };
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private getLatestLabel(): string {
    let last = 'Загрузка данных...';
    for (const entry of this.activeRequests.values()) {
      last = entry.label;
    }
    return last;
  }

  begin(url: string, method?: string, opts?: { silent?: boolean }): number | null {
    if (opts?.silent || isSilentBackgroundRequest(url, method)) return null;

    const id = this.nextId++;
    const label = getHumanLoadingLabel(url, method);
    const timeout = setTimeout(() => {
      this.end(id);
    }, MAX_TRACKED_MS);
    this.activeRequests.set(id, { label, timeout });

    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }

    const wasEmpty = this.activeRequests.size === 1;
    this.state = {
      ...this.state,
      activeCount: this.activeRequests.size,
      label
    };

    if (wasEmpty) {
      if (!this.state.isLoading && !this.showTimer) {
        this.showTimer = setTimeout(() => {
          this.showTimer = null;
          if (this.activeRequests.size > 0) {
            this.shownAt = Date.now();
            this.state = {
              ...this.state,
              isLoading: true,
              label: this.getLatestLabel()
            };
            this.emit();
          }
        }, 120);
      }

      if (!this.state.isSlow && !this.slowTimer) {
        this.slowTimer = setTimeout(() => {
          this.slowTimer = null;
          if (this.activeRequests.size > 0) {
            this.state = {
              ...this.state,
              isLoading: true,
              isSlow: true,
              label: this.getLatestLabel()
            };
            this.emit();
          }
        }, 550);
      }
    } else if (this.state.isLoading) {
      this.emit();
    }

    return id;
  }

  end(id: number | null) {
    if (id === null) return;
    const entry = this.activeRequests.get(id);
    if (!entry) return;
    clearTimeout(entry.timeout);
    this.activeRequests.delete(id);

    if (this.activeRequests.size > 0) {
      this.state = {
        ...this.state,
        activeCount: this.activeRequests.size,
        label: this.getLatestLabel()
      };
      if (this.state.isLoading) {
        this.emit();
      }
      return;
    }

    // All tracked requests completed
    if (this.showTimer) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    if (this.slowTimer) {
      clearTimeout(this.slowTimer);
      this.slowTimer = null;
    }

    if (!this.state.isLoading) {
      this.state = {
        activeCount: 0,
        isLoading: false,
        isSlow: false,
        label: 'Загрузка данных...'
      };
      return;
    }

    // Keep visible briefly (min 220ms) to avoid harsh single-frame flicker
    const elapsed = Date.now() - this.shownAt;
    const remaining = Math.max(0, 220 - elapsed);
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.activeRequests.size === 0) {
        this.state = {
          activeCount: 0,
          isLoading: false,
          isSlow: false,
          label: 'Загрузка данных...'
        };
        this.emit();
      }
    }, remaining);
  }

  getState(): NetworkActivityState {
    return { ...this.state };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const networkActivity = new NetworkActivityTracker();

export function useNetworkActivity(): NetworkActivityState {
  const [state, setState] = useState<NetworkActivityState>(() => networkActivity.getState());
  useEffect(() => networkActivity.subscribe(setState), []);
  return state;
}
