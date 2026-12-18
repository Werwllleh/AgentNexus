import React, { useState, useEffect, useRef } from 'react';
import {
  Globe,
  Monitor,
  Tablet,
  Smartphone,
  RotateCw,
  ExternalLink,
  Maximize2,
  Minimize2,
  X,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Zap,
  ChevronDown,
  ChevronRight
} from 'lucide-react';
import { DevPortInfo } from '../types.ts';
import { fetchDevPorts } from '../services/api.ts';

interface WebPreviewDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string | null;
  projectName?: string;
  serverId?: string | null;
  serverName?: string | null;
}

type DeviceMode = 'desktop' | 'tablet' | 'mobile';

export const WebPreviewDrawer: React.FC<WebPreviewDrawerProps> = ({
  isOpen,
  onClose,
  projectId,
  projectName,
  serverId,
  serverName
}) => {
  const isRemoteServer = Boolean(serverId && serverId !== 'local');
  const [deviceMode, setDeviceMode] = useState<DeviceMode>('desktop');
  const [isLandscape, setIsLandscape] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [useProxy, setUseProxy] = useState(false);
  const [detectedPorts, setDetectedPorts] = useState<DevPortInfo[]>([]);
  const [isLoadingPorts, setIsLoadingPorts] = useState(false);
  const [selectedPort, setSelectedPort] = useState<number>(5173);
  const [pathInput, setPathInput] = useState<string>('/');
  const [activeUrl, setActiveUrl] = useState<string>('http://localhost:5173');
  const [urlInput, setUrlInput] = useState<string>('http://localhost:5173');
  const [isLoadingFrame, setIsLoadingFrame] = useState(false);
  const [reloadKey, setReloadKey] = useState<number>(0);
  const [otherPortsToggle, setOtherPortsToggle] = useState<boolean | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const projectPorts = projectId
    ? detectedPorts.filter((p) => p.projectId && p.projectId === projectId)
    : [];
  const otherPorts = detectedPorts.filter(
    (p) => !(projectId && p.projectId && p.projectId === projectId)
  );
  const isOtherPortsExpanded =
    otherPortsToggle !== null ? otherPortsToggle : projectPorts.length === 0;

  // Load detected listening dev ports
  const refreshPorts = async () => {
    setIsLoadingPorts(true);
    try {
      const ports = await fetchDevPorts(projectId, serverId);
      setDetectedPorts(ports);
      const currentProjectPorts = projectId
        ? ports.filter((p) => p.projectId && p.projectId === projectId)
        : [];
      // Auto-select preferred port if current is not in list
      if (ports.length > 0 && !ports.some((p) => p.port === selectedPort)) {
        const preferred =
          currentProjectPorts.find((p) => p.port >= 3000 && p.port <= 9999) ||
          currentProjectPorts[0] ||
          ports.find((p) => p.port >= 3000 && p.port <= 9999) ||
          ports[0];
        if (preferred) {
          setSelectedPort(preferred.port);
        }
      }
    } catch (err) {
      console.warn('Failed to refresh dev ports:', err);
    } finally {
      setIsLoadingPorts(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setOtherPortsToggle(null);
      if (isRemoteServer) setUseProxy(true);
      refreshPorts();
    }
  }, [isOpen, projectId, serverId, isRemoteServer]);

  // Compute effective URL based on port, path, and proxy mode (remote ALWAYS routes via Server A SSH tunnel!)
  useEffect(() => {
    const cleanPath = pathInput.startsWith('/') ? pathInput : '/' + pathInput;
    if (isRemoteServer && serverId) {
      const remoteProxyUrl = `${window.location.origin}/api/preview-proxy/remote/${encodeURIComponent(serverId)}/${selectedPort}${cleanPath}`;
      setActiveUrl(remoteProxyUrl);
      setUrlInput(remoteProxyUrl);
    } else if (useProxy) {
      const proxyUrl = `${window.location.origin}/api/preview-proxy/${selectedPort}${cleanPath}`;
      setActiveUrl(proxyUrl);
      setUrlInput(proxyUrl);
    } else {
      const hostname = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? 'localhost'
        : window.location.hostname;
      const directUrl = `http://${hostname}:${selectedPort}${cleanPath}`;
      setActiveUrl(directUrl);
      setUrlInput(directUrl);
    }
    setIsLoadingFrame(true);
  }, [selectedPort, pathInput, useProxy, isRemoteServer, serverId]);

  // Handle URL input submission
  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let target = urlInput.trim();
    if (!target) return;

    if (!target.startsWith('http://') && !target.startsWith('https://') && !target.startsWith('/')) {
      target = 'http://' + target;
    }

    // Try to parse port if input contains port
    try {
      const parsed = new URL(target, window.location.origin);
      if (parsed.port) {
        setSelectedPort(parseInt(parsed.port, 10));
      }
      setPathInput(parsed.pathname + parsed.search);
    } catch {
      // Keep as-is
    }

    setActiveUrl(target);
    setUrlInput(target);
    setIsLoadingFrame(true);
    setReloadKey((k) => k + 1);
  };

  // Reload iframe
  const handleReload = () => {
    setIsLoadingFrame(true);
    setReloadKey((k) => k + 1);
  };

  // Open in new tab
  const handleOpenExternal = () => {
    window.open(activeUrl, '_blank', 'noopener,noreferrer');
  };

  // Select a detected port pill
  const handleSelectPort = (port: number) => {
    setSelectedPort(port);
    setReloadKey((k) => k + 1);
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="web-preview-drawer"
      className={`fixed top-0 bottom-0 right-0 z-40 bg-white dark:bg-zinc-950 border-l border-zinc-200 dark:border-zinc-800 shadow-2xl flex flex-col transition-all duration-300 ${
        isMaximized
          ? 'w-full md:w-[calc(100vw-288px)]'
          : 'w-full sm:w-[580px] md:w-[680px] lg:w-[780px] xl:w-[880px]'
      }`}
    >
      {/* Top Header Bar */}
      <div className="h-11 px-3 sm:px-4 bg-zinc-100/90 dark:bg-zinc-900/90 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0 select-none gap-2">
        {/* Left: Title & Project */}
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 font-mono shrink-0">
            Live Preview
          </span>
          {projectName && (
            <span className="text-[11px] text-zinc-500 font-mono truncate max-w-[120px] sm:max-w-[200px] hidden xs:inline">
              • {projectName}
            </span>
          )}
          {isRemoteServer && serverName && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[10px] font-medium shrink-0">
              SSH-прокси · {serverName}
            </span>
          )}
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isLoadingFrame ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'
            }`}
            title={isLoadingFrame ? 'Загрузка страницы...' : 'Предпросмотр готов'}
          />
        </div>

        {/* Center: Device Viewport Switcher */}
        <div className="flex items-center bg-zinc-200/70 dark:bg-zinc-800/70 p-0.5 rounded-lg shrink-0 gap-0.5">
          <button
            type="button"
            data-testid="preview-mode-desktop"
            onClick={() => setDeviceMode('desktop')}
            className={`p-1.5 rounded-md text-xs font-medium transition cursor-pointer flex items-center gap-1 ${
              deviceMode === 'desktop'
                ? 'bg-white dark:bg-zinc-900 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
            title="Desktop (100% ширина)"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span className="hidden lg:inline text-[10px]">Desktop</span>
          </button>

          <button
            type="button"
            data-testid="preview-mode-tablet"
            onClick={() => setDeviceMode('tablet')}
            className={`p-1.5 rounded-md text-xs font-medium transition cursor-pointer flex items-center gap-1 ${
              deviceMode === 'tablet'
                ? 'bg-white dark:bg-zinc-900 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
            title="Tablet (768px)"
          >
            <Tablet className="w-3.5 h-3.5" />
            <span className="hidden lg:inline text-[10px]">Tablet</span>
          </button>

          <button
            type="button"
            data-testid="preview-mode-mobile"
            onClick={() => setDeviceMode('mobile')}
            className={`p-1.5 rounded-md text-xs font-medium transition cursor-pointer flex items-center gap-1 ${
              deviceMode === 'mobile'
                ? 'bg-white dark:bg-zinc-900 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
            title="Mobile (390px)"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span className="hidden lg:inline text-[10px]">Mobile</span>
          </button>

          {deviceMode !== 'desktop' && (
            <button
              type="button"
              data-testid="preview-toggle-orientation"
              onClick={() => setIsLandscape((prev) => !prev)}
              className={`p-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                isLandscape
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
              title={isLandscape ? 'Повернуть в портретный режим' : 'Повернуть в альбомный режим'}
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right: Window actions */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="preview-external-btn"
            onClick={handleOpenExternal}
            className="p-1.5 rounded text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition cursor-pointer"
            title="Открыть в новой вкладке браузера"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="preview-maximize-btn"
            onClick={() => setIsMaximized((prev) => !prev)}
            className="p-1.5 rounded text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition cursor-pointer hidden md:flex"
            title={isMaximized ? 'Восстановить ширину' : 'Развернуть на весь экран'}
          >
            {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            data-testid="preview-close-btn"
            onClick={onClose}
            className="p-1.5 rounded text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition cursor-pointer"
            title="Закрыть предпросмотр (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* URL Navigation & Mode Bar */}
      <div className="px-3 py-2 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-2">
        <form onSubmit={handleUrlSubmit} className="flex-1 flex items-center gap-1.5 min-w-0">
          <div className="flex-1 flex items-center bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 rounded-lg px-2.5 py-1 shadow-xs focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-transparent min-w-0">
            <span className="text-[11px] font-mono text-zinc-400 select-none mr-1 shrink-0">
              {useProxy ? 'proxy:' : 'http://'}
            </span>
            <input
              type="text"
              data-testid="preview-url-input"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="localhost:5173 или URL"
              className="w-full text-xs font-mono bg-transparent text-zinc-800 dark:text-zinc-200 outline-none truncate"
            />
          </div>

          <button
            type="submit"
            className="p-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition cursor-pointer shrink-0"
            title="Перейти"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="preview-reload-btn"
            onClick={handleReload}
            className={`p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition cursor-pointer shrink-0 ${
              isLoadingFrame ? 'animate-spin text-blue-500' : ''
            }`}
            title="Обновить страницу (F5)"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
        </form>

        {/* Proxy Mode Toggle */}
        <button
          type="button"
          onClick={() => setUseProxy((prev) => !prev)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-mono transition cursor-pointer shrink-0 border ${
            useProxy
              ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300'
              : 'bg-white dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
          }`}
          title={
            useProxy
              ? 'Прокси включен (обходит ограничения CORS и X-Frame-Options)'
              : 'Прямой доступ к localhost (быстрый HMR)'
          }
        >
          {useProxy ? <ShieldCheck className="w-3 h-3 text-blue-500" /> : <Zap className="w-3 h-3 text-zinc-400" />}
          <span className="hidden sm:inline">{useProxy ? 'Прокси' : 'Прямой'}</span>
        </button>
      </div>

      {/* Detected Dev Ports Pill Bar (Grouped by current project vs other server ports) */}
      <div className="px-3 py-1.5 bg-zinc-100/70 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto py-0.5 no-scrollbar">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500 dark:text-zinc-400 font-mono shrink-0">
              {projectId ? 'Порты проекта:' : 'Серверы:'}
            </span>

            {projectPorts.length > 0 ? (
              <div data-testid="current-project-ports" className="flex items-center gap-1.5">
                {projectPorts.map((p) => {
                  const isSelected = selectedPort === p.port;
                  return (
                    <button
                      key={p.port}
                      type="button"
                      onClick={() => handleSelectPort(p.port)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-medium transition cursor-pointer shrink-0 border ${
                        isSelected
                          ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                          : 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:border-blue-500'
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                      <span className="font-semibold">:{p.port}</span>
                      <span className={`text-[9px] ${isSelected ? 'text-blue-100' : 'text-blue-500 dark:text-blue-400'}`}>
                        {p.process !== 'unknown' ? p.process : 'app'}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="text-[11px] text-zinc-400 font-mono italic truncate">
                {isLoadingPorts
                  ? 'Поиск портов...'
                  : detectedPorts.length === 0
                  ? 'Активных dev-портов не найдено (запустите npm run dev)'
                  : 'Порты текущего проекта не запущены'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={refreshPorts}
            disabled={isLoadingPorts}
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition cursor-pointer shrink-0"
            title="Обновить список активных портов"
          >
            <RotateCw className={`w-3 h-3 ${isLoadingPorts ? 'animate-spin text-blue-500' : ''}`} />
          </button>
        </div>

        {otherPorts.length > 0 && (
          <div data-testid="other-server-ports" className="pt-0.5">
            <button
              type="button"
              data-testid="other-ports-toggle"
              onClick={() => setOtherPortsToggle(!isOtherPortsExpanded)}
              className="inline-flex items-center gap-1 text-[10px] font-mono font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer select-none transition"
            >
              {isOtherPortsExpanded ? (
                <ChevronDown className="w-3 h-3 shrink-0" />
              ) : (
                <ChevronRight className="w-3 h-3 shrink-0" />
              )}
              <span>Другие порты сервера ({otherPorts.length})</span>
            </button>

            {isOtherPortsExpanded && (
              <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                {otherPorts.map((p) => {
                  const isSelected = selectedPort === p.port;
                  const label = p.projectName || (p.process !== 'unknown' ? p.process : 'app');
                  return (
                    <button
                      key={p.port}
                      type="button"
                      onClick={() => handleSelectPort(p.port)}
                      title={p.projectName ? `${p.projectName} (${p.process})` : p.process}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-medium transition cursor-pointer shrink-0 border ${
                        isSelected
                          ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                          : 'bg-white dark:bg-zinc-800/80 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-blue-400'
                      }`}
                    >
                      <span className="font-semibold">:{p.port}</span>
                      <span className={`text-[9px] truncate max-w-[140px] ${isSelected ? 'text-blue-100' : 'text-zinc-400'}`}>
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Viewport Canvas & Mockup Frame */}
      <div className="flex-1 bg-zinc-200/50 dark:bg-zinc-950 p-2 sm:p-4 flex items-center justify-center overflow-auto relative">
        {deviceMode === 'desktop' && (
          <div className="w-full h-full bg-white dark:bg-zinc-900 rounded-lg shadow-sm overflow-hidden border border-zinc-200 dark:border-zinc-800 relative flex flex-col">
            <iframe
              ref={iframeRef}
              key={reloadKey}
              data-testid="preview-iframe"
              src={activeUrl}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
              title="Web Preview Desktop"
              className="w-full h-full bg-white border-0 flex-1"
              onLoad={() => setIsLoadingFrame(false)}
            />
          </div>
        )}

        {deviceMode === 'tablet' && (
          <div
            className={`transition-all duration-300 bg-zinc-900 rounded-2xl p-2.5 shadow-2xl border border-zinc-700 flex flex-col items-center justify-center relative ${
              isLandscape ? 'w-[900px] h-[640px]' : 'w-[640px] h-[860px]'
            } max-w-full max-h-full`}
          >
            {/* Tablet Camera dot */}
            <div className="w-2 h-2 rounded-full bg-zinc-800 border border-zinc-700 mb-1.5 shrink-0" />
            <div className="w-full h-full bg-white rounded-lg overflow-hidden relative flex-1">
              <iframe
                ref={iframeRef}
                key={reloadKey}
                data-testid="preview-iframe"
                src={activeUrl}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
                title="Web Preview Tablet"
                className="w-full h-full bg-white border-0"
                onLoad={() => setIsLoadingFrame(false)}
              />
            </div>
            {/* Tablet Home Bar */}
            <div className="w-28 h-1 rounded-full bg-zinc-700 mt-1.5 shrink-0" />
          </div>
        )}

        {deviceMode === 'mobile' && (
          <div
            className={`transition-all duration-300 bg-zinc-900 rounded-[32px] p-2.5 shadow-2xl border-2 border-zinc-700 flex flex-col items-center justify-center relative ${
              isLandscape ? 'w-[740px] h-[370px]' : 'w-[370px] h-[720px]'
            } max-w-full max-h-full`}
          >
            {/* Dynamic Island / Notch */}
            <div className="w-24 h-4 rounded-full bg-black border border-zinc-800 mb-1.5 flex items-center justify-center shrink-0">
              <div className="w-2 h-2 rounded-full bg-zinc-900 mr-2" />
            </div>
            <div className="w-full h-full bg-white rounded-[22px] overflow-hidden relative flex-1">
              <iframe
                ref={iframeRef}
                key={reloadKey}
                data-testid="preview-iframe"
                src={activeUrl}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
                title="Web Preview Mobile"
                className="w-full h-full bg-white border-0"
                onLoad={() => setIsLoadingFrame(false)}
              />
            </div>
            {/* Home indicator bar */}
            <div className="w-28 h-1 rounded-full bg-zinc-600 mt-1.5 shrink-0" />
          </div>
        )}

        {/* Informative Tip when server might not be running */}
        <div className="absolute bottom-2 left-2 right-2 pointer-events-none flex justify-center">
          <div className="bg-zinc-900/80 backdrop-blur-sm text-zinc-300 text-[10px] font-mono px-3 py-1 rounded-full border border-zinc-700/60 shadow-lg flex items-center gap-1.5 pointer-events-auto">
            <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
            <span>Совет: запускайте dev-сервер в Терминале (`npm run dev`)</span>
          </div>
        </div>
      </div>
    </div>
  );
};
