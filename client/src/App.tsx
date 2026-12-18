import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Project, Conversation, ConversationDetail, Message, Step, VersionInfo, AppMode, MeTab, AIEngine, SecretPayload, AuthUser, UserUsageCounts, ProjectMismatchInfo, QueuedTurn } from './types.ts';
import {
  fetchProjects,
  fetchProject,
  fetchAllConversations,
  fetchConversations,
  fetchConversation,
  createConversation,
  renameConversation,
  updateConversationMeta,
  deleteConversation,
  sendPrompt,
  stopConversation,
  removeQueuedTurn,
  moveQueuedTurn,
  clearQueuedTurns,
  runNextQueuedTurn,
  checkAuth,
  refreshSession,
  logout,
  fetchVersionInfo,
  fetchEngines,
  fetchHealthInfo,
  mergeWorktree,
  discardWorktree,
  reportUxTelemetry
} from './services/api.ts';
import { wsClient } from './services/websocket.ts';
import { Theme, getInitialTheme, applyTheme } from './services/theme.ts';
import { buildAppRouteHref, buildSessionHref, isUuid, parseUrlRoute } from './services/sessionUrl.ts';
import { Sidebar } from './components/Sidebar.tsx';
import { SessionsInbox } from './components/SessionsInbox.tsx';
import { TopBar } from './components/TopBar.tsx';
import { GlobalLoadingBar } from './components/GlobalLoadingBar.tsx';
import { UpdateReloadToast } from './components/UpdateReloadToast.tsx';
import { ChatArea } from './components/ChatArea.tsx';
import { LoginView } from './components/LoginView.tsx';
import { AppSplashLoader } from './components/AppSplashLoader.tsx';
import { DirectoryPickerModal } from './components/DirectoryPickerModal.tsx';
import { ProjectFileExplorerModal } from './components/ProjectFileExplorerModal.tsx';
import { Pm2LogsDrawer } from './components/Pm2LogsDrawer.tsx';
import { CreateWorktreeModal } from './components/CreateWorktreeModal.tsx';
import { TerminalDrawer } from './components/TerminalDrawer.tsx';
import { WebPreviewDrawer } from './components/WebPreviewDrawer.tsx';
import { NotificationSettingsModal } from './components/NotificationSettingsModal.tsx';
import { UpdateModal } from './components/UpdateModal.tsx';
import { ImportSessionModal } from './components/ImportSessionModal.tsx';
import { AccountHubPage } from './components/AccountHubPage.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { ProjectMismatchModal } from './components/ProjectMismatchModal.tsx';
import {
  initServiceWorker,
  notifyAgentTurnDone,
  notifyAgentQuestion
} from './services/notificationService.ts';

export const App: React.FC = () => {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [splashDismissed, setSplashDismissed] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [userUsage, setUserUsage] = useState<UserUsageCounts | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const initialRouteRef = useRef(parseUrlRoute());
  const initialUrlSessionRef = useRef<string | null>(initialRouteRef.current.sessionId);
  const isPopStateNavRef = useRef(false);
  const [appMode, setAppMode] = useState<AppMode>(() => initialRouteRef.current.mode || 'projects');
  const [lastUserProjectId, setLastUserProjectId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [chatProject, setChatProject] = useState<Project | null>(null);
  const [isProjectsLoaded, setIsProjectsLoaded] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() => {
    if (initialRouteRef.current.mode === 'chat') return 'chat-general';
    return initialRouteRef.current.projectId;
  });
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [allSessions, setAllSessions] = useState<Conversation[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(() => {
    return initialRouteRef.current.sessionId;
  });
  const [mobileView, setMobileView] = useState<'sessions' | 'chat'>(() =>
    initialRouteRef.current.sessionId ? 'chat' : 'sessions'
  );
  const [sessionsScope, setSessionsScopeState] = useState<'projects' | 'recent'>(() => {
    if (initialRouteRef.current.sessionsScope) {
      return initialRouteRef.current.sessionsScope;
    }
    try {
      return window.sessionStorage.getItem('pm_sessions_scope') === 'recent' ? 'recent' : 'projects';
    } catch {
      return 'projects';
    }
  });
  const setSessionsScope = useCallback((next: 'projects' | 'recent') => {
    setSessionsScopeState(next);
    try {
      window.sessionStorage.setItem('pm_sessions_scope', next);
    } catch {
      // ignore storage errors
    }
  }, []);
  const pendingConversationIdRef = useRef<string | null>(null);
  const [conversationDetail, setConversationDetail] = useState<ConversationDetail | null>(null);
  const conversationDetailRef = useRef<ConversationDetail | null>(null);
  conversationDetailRef.current = conversationDetail;
  const sendingConvIdRef = useRef<string | null>(null);
  const lastPromptSentRef = useRef<{ convId: string; ts: number } | null>(null);
  const detailFetchSeqRef = useRef<number>(0);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [isLoadingConversations, setIsLoadingConversations] = useState(false);
  const [isLoadingConversationDetail, setIsLoadingConversationDetail] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const isRunningRef = useRef(false);
  isRunningRef.current = isRunning;
  const [activeAssistantMsgId, setActiveAssistantMsgId] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [projectMismatchState, setProjectMismatchState] = useState<{
    info: ProjectMismatchInfo;
    pendingSend: {
      promptText: string;
      mode?: string;
      effort?: string;
      engine?: string;
      model?: string;
      plannerModel?: string;
      executorModel?: string;
      secret?: SecretPayload | null;
    };
  } | null>(null);
  const [restoredDraft, setRestoredDraft] = useState<{ id: number; text: string; mode?: 'replace' | 'append' } | null>(null);
  const [queuedTurns, setQueuedTurns] = useState<QueuedTurn[]>([]);
  const [composerNotice, setComposerNotice] = useState<{
    id: number;
    type: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const composerNoticeTimerRef = useRef<number | null>(null);
  const initialBuildIdRef = useRef<string | null>(null);
  const dismissedBuildIdRef = useRef<string | null>(null);
  const lastBuildCheckRef = useRef<number>(0);
  const [pendingBuildId, setPendingBuildId] = useState<string | null>(null);

  const handleIncomingBuildId = useCallback((buildId?: string | null) => {
    if (!buildId) return;
    if (!initialBuildIdRef.current) {
      initialBuildIdRef.current = buildId;
      return;
    }
    if (buildId !== initialBuildIdRef.current && buildId !== dismissedBuildIdRef.current) {
      setPendingBuildId(buildId);
    }
  }, []);

  const showComposerNotice = useCallback(
    (type: 'info' | 'success' | 'error', text: string, durationMs = 3500) => {
      if (composerNoticeTimerRef.current) {
        window.clearTimeout(composerNoticeTimerRef.current);
      }
      setComposerNotice({ id: Date.now(), type, text });
      if (durationMs > 0) {
        composerNoticeTimerRef.current = window.setTimeout(() => {
          setComposerNotice(null);
          composerNoticeTimerRef.current = null;
        }, durationMs);
      }
    },
    []
  );

  const syncConversationQueueCount = useCallback((convId: string | null | undefined, count: number) => {
    if (!convId) return;
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, queuedCount: count } : c))
    );
    setAllSessions((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, queuedCount: count } : c))
    );
  }, []);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isDirectoryPickerOpen, setIsDirectoryPickerOpen] = useState(false);
  const [isProjectFilesOpen, setIsProjectFilesOpen] = useState(false);
  const [isCreateWorktreeOpen, setIsCreateWorktreeOpen] = useState(false);
  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isPm2LogsOpen, setIsPm2LogsOpen] = useState(false);
  const lastNonProfileModeRef = useRef<'projects' | 'chat'>('projects');
  const [meTab, setMeTab] = useState<MeTab>(
    () => initialRouteRef.current.meTab || (initialRouteRef.current.adminTab || 'profile')
  );
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [isImportSessionOpen, setIsImportSessionOpen] = useState(false);
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);

  // Unified AI Engine / Model / Mode / Effort state (lifted from PromptInput so Starter Cards,
  // Interactive Question 1-click replies, Chat Mode, and Projects Mode stay 100% consistent)
  const [availableEngines, setAvailableEngines] = useState<AIEngine[]>([]);
  const availableEnginesRef = useRef<AIEngine[]>([]);
  availableEnginesRef.current = availableEngines;
  const [isRefreshingEngines, setIsRefreshingEngines] = useState(false);
  const [selectedEngine, setSelectedEngine] = useState<string>(() => {
    const saved = localStorage.getItem('nexus_engine');
    if (saved === 'gemini-chat') return 'gemini';
    return saved || 'gemini';
  });
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    return localStorage.getItem('nexus_model') || 'auto';
  });
  const [selectedPlannerModel, setSelectedPlannerModel] = useState<string>(() => {
    return localStorage.getItem('nexus_planner_model') || 'auto';
  });
  const [selectedExecutorModel, setSelectedExecutorModel] = useState<string>(() => {
    return localStorage.getItem('nexus_executor_model') || 'auto';
  });
  const [selectedMode, setSelectedMode] = useState<string>(() => {
    return localStorage.getItem('nexus_mode') || 'auto';
  });
  const [selectedEffort, setSelectedEffort] = useState<string>(() => {
    return localStorage.getItem('nexus_effort') || 'high';
  });

  // Persist selections in localStorage
  useEffect(() => {
    localStorage.setItem('nexus_engine', selectedEngine);
  }, [selectedEngine]);

  useEffect(() => {
    localStorage.setItem('nexus_model', selectedModel);
  }, [selectedModel]);

  useEffect(() => {
    localStorage.setItem('nexus_planner_model', selectedPlannerModel);
  }, [selectedPlannerModel]);

  useEffect(() => {
    localStorage.setItem('nexus_executor_model', selectedExecutorModel);
  }, [selectedExecutorModel]);

  useEffect(() => {
    localStorage.setItem('nexus_mode', selectedMode);
  }, [selectedMode]);

  useEffect(() => {
    localStorage.setItem('nexus_effort', selectedEffort);
  }, [selectedEffort]);

  // Load AI engines & validate saved selection for the active context ('chat' | 'projects')
  const loadEngines = useCallback(async (forceRefresh = false, contextOverride?: 'chat' | 'projects') => {
    setIsRefreshingEngines(true);
    try {
      const ctx = contextOverride || (appMode === 'chat' ? 'chat' : 'projects');
      const engines = await fetchEngines(forceRefresh, ctx);
      setAvailableEngines(engines);

      setSelectedEngine((prevEng) => {
        let cur = engines.find((e) => e.id === prevEng && e.isAvailable !== false);
        if (!cur) {
          cur = engines.find((e) => e.isAvailable !== false) || engines[0];
        }
        const nextEngId = cur?.id || 'gemini';

        if (cur && cur.models.length > 0) {
          setSelectedModel((prevMod) => {
            if (cur!.models.some((m) => m.id === prevMod)) return prevMod;
            const def = cur!.models.find((m) => m.default) || cur!.models[0];
            return def.id;
          });
        }

        const geminiEng = engines.find((e) => e.id === 'gemini');
        if (geminiEng && geminiEng.models.length > 0) {
          const validSub = (id: string) =>
            id === 'auto' || geminiEng.models.some((m) => m.id === id && m.id !== 'auto' && !m.isOrchestrator);
          setSelectedPlannerModel((prev) => (validSub(prev) ? prev : 'auto'));
          setSelectedExecutorModel((prev) => (validSub(prev) ? prev : 'auto'));
        }
        return nextEngId;
      });
    } catch (err) {
      console.warn('Failed to fetch engines:', err);
    } finally {
      setIsRefreshingEngines(false);
    }
  }, [appMode]);

  const handleEngineChange = useCallback(
    (newEngineId: string) => {
      const target = availableEngines.find((e) => e.id === newEngineId);
      if (target && target.isAvailable === false) return;
      setSelectedEngine(newEngineId);
      if (target && target.models.length > 0) {
        const def = target.models.find((m) => m.default) || target.models[0];
        setSelectedModel(def.id);
      }
    },
    [availableEngines]
  );

  const activeModelDisplayName = useMemo(() => {
    const eng = availableEngines.find((e) => e.id === selectedEngine) || availableEngines[0];
    const mod = eng?.models.find((m) => m.id === selectedModel);
    return mod?.name || (selectedModel === 'auto' ? 'Auto' : selectedModel);
  }, [availableEngines, selectedEngine, selectedModel]);

  // Theme sync
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Check auth state on start
  const verifyAuth = useCallback(async () => {
    const res = await checkAuth();
    setIsAuthenticated(res.authenticated);
    const u = res.user || null;
    setCurrentUser(u);
    setUserUsage(res.usage || null);
    if (u && !u.isSuperAdmin && u.accessScope === 'chat_only') {
      setAppMode('chat');
      setSelectedProjectId('chat-general');
      setMobileView('chat');
    } else if (u && !u.isSuperAdmin && !u.canUseChat) {
      setAppMode('projects');
    } else if (u && !u.isSuperAdmin && initialRouteRef.current.mode === 'admin') {
      setAppMode('projects');
    }
  }, []);

  useEffect(() => {
    verifyAuth();
    initServiceWorker();

    const handleUnauthorized = () => {
      setIsAuthenticated(false);
      wsClient.disconnect();
    };

    window.addEventListener('auth_unauthorized', handleUnauthorized);
    return () => {
      window.removeEventListener('auth_unauthorized', handleUnauthorized);
    };
  }, [verifyAuth]);

  // Silent sliding session background refresher
  useEffect(() => {
    if (!isAuthenticated) return;

    const handleActive = () => {
      refreshSession();
    };

    // Auto-refresh timer every 6 hours
    const refreshTimer = setInterval(() => {
      refreshSession();
    }, 6 * 60 * 60 * 1000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshSession();
      }
    };

    window.addEventListener('focus', handleActive);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(refreshTimer);
      window.removeEventListener('focus', handleActive);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isAuthenticated]);

  // Load version info & AI engines once authenticated or when switching between Chat and Projects
  useEffect(() => {
    if (isAuthenticated) {
      if (currentUser?.isSuperAdmin) {
        fetchVersionInfo().then(setVersionInfo).catch(() => {});
      }
      if (appMode !== 'admin') {
        loadEngines(false, appMode === 'chat' ? 'chat' : 'projects');
      }
    }
  }, [isAuthenticated, currentUser?.isSuperAdmin, appMode, loadEngines]);

  // Global hotkeys (Terminal Ctrl+`, Preview Alt+P, Escape) — gated by RBAC permissions
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Toggle terminal: Ctrl+` or Cmd+`
      if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        if (currentUser && !currentUser.isSuperAdmin && !currentUser.canUseTerminal) return;
        e.preventDefault();
        setIsTerminalOpen((prev) => !prev);
      }
      // Toggle preview: Alt+P
      if (e.altKey && (e.key === 'p' || e.key === 'P' || e.key === 'з' || e.key === 'З')) {
        if (currentUser && !currentUser.isSuperAdmin && !currentUser.canUsePreviewProxy) return;
        e.preventDefault();
        setIsPreviewOpen((prev) => !prev);
      }
      // Close preview on Escape if open
      if (e.key === 'Escape' && isPreviewOpen) {
        setIsPreviewOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPreviewOpen, currentUser]);

  // Open a session directly by UUID (used for direct /s/<uuid> links and browser Back/Forward)
  const openSessionById = useCallback(async (sessionId: string) => {
    if (!sessionId || !isUuid(sessionId)) return false;
    setIsLoadingConversationDetail(true);
    try {
      const detail = await fetchConversation(sessionId);
      if (!detail || !detail.id) return false;
      pendingConversationIdRef.current = detail.id;
      const isChatConv = detail.project_id === 'chat-general';
      setAppMode(isChatConv ? 'chat' : 'projects');
      setSelectedProjectId(detail.project_id);
      setSelectedConversationId(detail.id);
      setConversationDetail(detail);
      setIsRunning(detail.isRunning);
      setMobileView('chat');
      wsClient.subscribe(detail.id);
      if (detail.isRunning) {
        const streamingMsg = detail.messages.find((m) => m.role === 'assistant' && m.status === 'streaming');
        setActiveAssistantMsgId(streamingMsg?.id || null);
      } else {
        setActiveAssistantMsgId(null);
      }
      return true;
    } catch (err) {
      console.warn('[URL Route] Could not open session by UUID:', sessionId, err);
      return false;
    } finally {
      initialUrlSessionRef.current = null;
      setIsLoadingConversationDetail(false);
    }
  }, []);

  // Sync URL with active appMode (/chat, /projects, /projects/<id>, /me, /me/<tab>) or session UUID (/s/<uuid>)
  useEffect(() => {
    if (typeof window === 'undefined' || !isAuthenticated) return;
    if (appMode !== 'admin' && appMode !== 'profile' && !isProjectsLoaded) return;
    if (initialUrlSessionRef.current) return;

    const currentFull = `${window.location.pathname}${window.location.search}`;
    const targetUrl = buildAppRouteHref({
      mode: appMode === 'admin' ? 'profile' : appMode,
      projectId: selectedProjectId,
      sessionId: appMode === 'admin' || appMode === 'profile' ? null : selectedConversationId,
      meTab: currentUser?.isSuperAdmin ? meTab : 'profile',
      sessionsScope,
    });

    if (currentFull !== targetUrl) {
      if (isPopStateNavRef.current) {
        isPopStateNavRef.current = false;
      } else if (
        (window.location.pathname === '/' && !window.location.search) ||
        (window.location.pathname.startsWith('/projects') && targetUrl.startsWith('/projects'))
      ) {
        // Initial root normalization & switching Проекты <-> Последние use replaceState so Back from /s/<uuid> returns directly to the active tab
        window.history.replaceState(null, '', targetUrl);
      } else {
        window.history.pushState(null, '', targetUrl);
      }
    }
  }, [selectedProjectId, selectedConversationId, appMode, meTab, sessionsScope, currentUser?.isSuperAdmin, isProjectsLoaded, isAuthenticated]);

  // Handle browser Back / Forward navigation across /chat, /projects, /me/<tab> and /s/<uuid>
  useEffect(() => {
    const handlePopState = () => {
      isPopStateNavRef.current = true;
      const { mode, sessionId, projectId, meTab: parsedMeTab, adminTab, sessionsScope: parsedScope } = parseUrlRoute();
      if (mode === 'profile' || mode === 'admin') {
        const nextTab = currentUser?.isSuperAdmin ? (parsedMeTab || adminTab || 'profile') : 'profile';
        setMeTab(nextTab);
        setAppMode('profile');
        return;
      }
      if (sessionId) {
        if (mode === 'chat') {
          setAppMode('chat');
        }
        openSessionById(sessionId);
        return;
      }
      if (mode === 'chat') {
        setAppMode('chat');
        setSelectedConversationId(null);
        setConversationDetail(null);
        setSelectedProjectId('chat-general');
        setMobileView('chat');
        return;
      }
      setAppMode('projects');
      setSelectedConversationId(null);
      setConversationDetail(null);
      if (parsedScope === 'recent') {
        setSessionsScope('recent');
      } else if (parsedScope === 'projects' || projectId) {
        setSessionsScope('projects');
      }
      setSelectedProjectId(projectId);
      setMobileView('sessions');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [openSessionById, currentUser?.isSuperAdmin, setSessionsScope]);

  // Load projects
  const loadProjects = useCallback(async () => {
    setIsLoadingProjects(true);
    try {
      const data = await fetchProjects();
      setProjects(data);
      setIsProjectsLoaded(true);

      const { sessionId: urlSession, projectId: urlProj } = parseUrlRoute();
      // Do not clear selected project if we are restoring a direct /s/<uuid> session URL
      if (urlSession || initialUrlSessionRef.current) {
        return;
      }
      if (urlProj && data.some((p) => p.id === urlProj)) {
        setSelectedProjectId(urlProj);
      } else {
        // Preserve chat-general for chat_only / AI Chat mode!
        setSelectedProjectId((prev) => (prev === 'chat-general' ? prev : null));
        if (urlProj && urlProj !== 'chat-general') {
          window.history.replaceState(null, '', '/projects');
        }
      }
    } catch (err) {
      console.error('Error loading projects:', err);
      setIsProjectsLoaded(true);
    } finally {
      setIsLoadingProjects(false);
    }
  }, []);

  // Load all sessions across all projects (for global Sessions Inbox & Active/Waiting grouping)
  const loadAllSessions = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    try {
      const list = await fetchAllConversations(150, { silent });
      setAllSessions(list);
      return list;
    } catch (err) {
      console.error('Error loading all sessions:', err);
      return [];
    }
  }, []);

  // Load conversations for project
  const loadConversations = useCallback(
    async (projId: string, { silent = false }: { silent?: boolean } = {}) => {
      if (!silent) {
        setIsLoadingConversations(true);
      }
      try {
        const list = await fetchConversations(projId, { silent });
        setConversations(list);
        return list;
      } catch (err) {
        console.error('Error loading conversations:', err);
        return [];
      } finally {
        if (!silent) {
          setIsLoadingConversations(false);
        }
      }
    },
    []
  );

  // Load single conversation detail (protected against stale out-of-order responses & in-flight prompt sends)
  const loadConversationDetail = useCallback(
    async (
      convId: string,
      { skipSubscribe = false, silent = false }: { skipSubscribe?: boolean; silent?: boolean } = {}
    ) => {
      if (sendingConvIdRef.current === convId) {
        setIsLoadingConversationDetail(false);
        return;
      }
      const seq = ++detailFetchSeqRef.current;
      const isSameConversation = conversationDetailRef.current?.id === convId;
      const isSilentRequest = silent || skipSubscribe || isSameConversation;
      if (!isSilentRequest) {
        setIsLoadingConversationDetail(true);
      }
      try {
        const detail = await fetchConversation(convId, { silent: isSilentRequest });
        // Discard stale response if a newer fetch or prompt send happened while this GET was in flight
        if (seq !== detailFetchSeqRef.current || sendingConvIdRef.current === convId) {
          return;
        }
        conversationDetailRef.current = detail;
        isRunningRef.current = Boolean(detail.isRunning);
        setConversationDetail(detail);
        setQueuedTurns(Array.isArray(detail.queuedTurns) ? detail.queuedTurns : []);
        setIsRunning(detail.isRunning || false);
        setActiveAssistantMsgId(detail.activeAssistantMessageId || null);
        if (!skipSubscribe) {
          wsClient.subscribe(convId);
        }

        // Sync active model/engine selector ONLY when switching to a DIFFERENT conversation.
        // Never overwrite the user's unsent model/mode selection during background tab-focus / WS resync!
        if (!isSameConversation) {
          const engines = availableEnginesRef.current;
          if (detail.engine && engines.length > 0) {
            const eng = engines.find((e) => e.id === detail.engine && e.isAvailable !== false);
            if (eng) {
              setSelectedEngine(eng.id);
              if (detail.model && eng.models.some((m) => m.id === detail.model)) {
                setSelectedModel(detail.model);
              }
              if (eng.id === 'gemini') {
                setSelectedPlannerModel(detail.planner_model || 'auto');
                setSelectedExecutorModel(detail.executor_model || 'auto');
              }
            }
          }
          if (detail.mode) setSelectedMode(detail.mode);
          if (detail.effort) setSelectedEffort(detail.effort);
        }
      } catch (err) {
        console.error('Error loading conversation detail:', err);
      } finally {
        if (
          seq === detailFetchSeqRef.current ||
          sendingConvIdRef.current === convId ||
          conversationDetailRef.current?.id === convId
        ) {
          setIsLoadingConversationDetail(false);
        }
      }
    },
    []
  );

  // Initialize data when authenticated
  useEffect(() => {
    if (isAuthenticated) {
      wsClient.connect();
      loadProjects();
      loadAllSessions();
      if (initialUrlSessionRef.current) {
        const targetSessionId = initialUrlSessionRef.current;
        openSessionById(targetSessionId).then((opened) => {
          if (!opened) {
            setSelectedConversationId(null);
            setMobileView('sessions');
            if (typeof window !== 'undefined') {
              window.history.replaceState(null, '', '/');
            }
          }
        });
      }
      fetchProject('chat-general').then(setChatProject).catch(() => {});
      fetchHealthInfo().then((info) => handleIncomingBuildId(info?.buildId));

      const unsubConn = wsClient.on('connection_change', ({ connected }) => {
        setIsConnected(connected);
      });

      const unsubBuildInfo = wsClient.on('client_build_info', (data) => {
        handleIncomingBuildId(data?.buildId);
      });

      const unsubAccountSwitched = wsClient.on('account_switched', () => {
        setUsageRefreshKey((k) => k + 1);
        fetchEngines(true, appMode === 'chat' ? 'chat' : 'projects')
          .then((list) => setAvailableEngines(list))
          .catch(() => {});
      });

      const unsubAuthErr = wsClient.on('auth_error', () => {
        setIsAuthenticated(false);
      });

      return () => {
        unsubConn();
        unsubBuildInfo();
        unsubAccountSwitched();
        unsubAuthErr();
      };
    } else {
      wsClient.disconnect();
    }
  }, [isAuthenticated, loadProjects, loadAllSessions, handleIncomingBuildId]);

  // When selected project changes
  useEffect(() => {
    if (!isAuthenticated) return;
    if (!selectedProjectId) {
      setConversations([]);
      setSelectedConversationId(null);
      setConversationDetail(null);
      setQueuedTurns([]);
      setIsRunning(false);
      setActiveAssistantMsgId(null);
      wsClient.unsubscribe();
      return;
    }

    loadConversations(selectedProjectId).then((convList) => {
      const pendingId = pendingConversationIdRef.current;
      if (pendingId) {
        pendingConversationIdRef.current = null;
        setSelectedConversationId(pendingId);
        return;
      }
      if (convList.length > 0) {
        setSelectedConversationId(convList[0].id);
      } else {
        setSelectedConversationId(null);
        setConversationDetail(null);
        setIsRunning(false);
        setActiveAssistantMsgId(null);
        wsClient.unsubscribe();
      }
    });
  }, [selectedProjectId, isAuthenticated, loadConversations]);

  // When selected conversation changes
  useEffect(() => {
    if (selectedConversationId && isAuthenticated) {
      // Do not overwrite optimistic messages while POST /api/prompt for this conversation is still in flight
      if (sendingConvIdRef.current === selectedConversationId) {
        return;
      }
      loadConversationDetail(selectedConversationId);
    } else {
      detailFetchSeqRef.current += 1;
      setIsLoadingConversationDetail(false);
      setConversationDetail(null);
      setQueuedTurns([]);
      setIsRunning(false);
      setActiveAssistantMsgId(null);
      wsClient.unsubscribe();
    }
  }, [selectedConversationId, isAuthenticated, loadConversationDetail]);

  // WebSocket event listeners for streaming and state sync
  useEffect(() => {
    if (!isAuthenticated) return;

    // 1. Sync state (on connect or subscribe)
    const unsubSync = wsClient.on('sync_state', (data) => {
      if (data.conversationId !== selectedConversationId) return;
      if (conversationDetailRef.current?.id === selectedConversationId) {
        setIsLoadingConversationDetail(false);
      }

      if (Array.isArray(data.queue)) {
        setQueuedTurns(data.queue);
      }

      // Ignore premature isRunning:false sync_state sent before POST /api/prompt finishes registering the session
      // (including delayed WS frames arriving shortly after HTTP response on mobile/tunnel networks)
      const isRecentSend =
        lastPromptSentRef.current?.convId === data.conversationId &&
        Date.now() - lastPromptSentRef.current.ts < 2500;
      if (!data.isRunning && (sendingConvIdRef.current === data.conversationId || isRecentSend)) {
        return;
      }

      setIsRunning(data.isRunning);
      if (data.isRunning) {
        isRunningRef.current = true;
        setActiveAssistantMsgId(data.assistantMessageId);

        setConversationDetail((prev) => {
          if (!prev) return prev;
          const messages = [...prev.messages];
          let existingIdx = messages.findIndex((m) => m.id === data.assistantMessageId);
          if (existingIdx < 0) {
            existingIdx = messages.findIndex(
              (m) => m.role === 'assistant' && (m.id.startsWith('temp-asst-') || m.status === 'streaming')
            );
          }

          const updatedMsg: Message = {
            id: data.assistantMessageId,
            conversation_id: data.conversationId,
            role: 'assistant',
            content: data.currentContent || (existingIdx >= 0 ? messages[existingIdx].content : ''),
            created_at: existingIdx >= 0 ? messages[existingIdx].created_at : Date.now(),
            status: 'streaming',
            engine: existingIdx >= 0 ? messages[existingIdx].engine : undefined,
            model: existingIdx >= 0 ? messages[existingIdx].model : undefined,
            steps: data.currentSteps?.length ? data.currentSteps : (existingIdx >= 0 ? messages[existingIdx].steps || [] : [])
          };

          if (existingIdx >= 0) {
            messages[existingIdx] = updatedMsg;
          } else {
            messages.push(updatedMsg);
          }

          return { ...prev, isRunning: true, messages };
        });
      } else {
        // Server says this conversation is NOT running anymore — if UI thought it was still running
        // or still shows a streaming placeholder, fetch authoritative final state from DB without re-subscribing
        const wasRunning = isRunningRef.current;
        const hasStreamingMsg = Boolean(
          conversationDetailRef.current?.messages?.some((m) => m.status === 'streaming')
        );
        isRunningRef.current = false;
        setActiveAssistantMsgId(null);
        if ((wasRunning || hasStreamingMsg) && selectedConversationId) {
          loadConversationDetail(selectedConversationId, { skipSubscribe: true, silent: true });
          if (selectedProjectId) {
            loadConversations(selectedProjectId, { silent: true });
          }
        }
      }
    });

    // 2. Text delta
    const unsubDelta = wsClient.on('text_delta', (data) => {
      if (data.conversationId && data.conversationId !== selectedConversationId) return;
      if (conversationDetailRef.current?.id === selectedConversationId) {
        setIsLoadingConversationDetail(false);
      }
      setConversationDetail((prev) => {
        if (!prev) return prev;
        const messages = [...prev.messages];
        let existingIdx = messages.findIndex((m) => m.id === data.messageId);
        if (existingIdx < 0) {
          existingIdx = messages.findIndex(
            (m) => m.role === 'assistant' && (m.id.startsWith('temp-asst-') || m.status === 'streaming')
          );
        }

        if (existingIdx >= 0) {
          messages[existingIdx] = {
            ...messages[existingIdx],
            id: data.messageId,
            conversation_id: data.conversationId,
            content: data.fullContent,
            status: 'streaming',
            engine: data.engine || messages[existingIdx].engine,
            model: data.model || messages[existingIdx].model
          };
        } else {
          messages.push({
            id: data.messageId,
            conversation_id: data.conversationId,
            role: 'assistant',
            content: data.fullContent,
            created_at: Date.now(),
            status: 'streaming',
            engine: data.engine || null,
            model: data.model || null,
            steps: []
          });
        }

        return { ...prev, messages };
      });
    });

    // 3. Tool update
    const unsubTool = wsClient.on('tool_update', (data) => {
      if (data.conversationId && data.conversationId !== selectedConversationId) return;
      if (conversationDetailRef.current?.id === selectedConversationId) {
        setIsLoadingConversationDetail(false);
      }
      if (data.step?.toolName === 'ask_question') {
        const questionText = data.step.toolParams?.questions?.[0]?.question || 'Требуется подтверждение';
        notifyAgentQuestion({
          projectName: selectedProject?.name,
          questionText
        });
      }

      setConversationDetail((prev) => {
        if (!prev) return prev;
        const messages = [...prev.messages];
        let existingIdx = messages.findIndex((m) => m.id === data.messageId);
        if (existingIdx < 0) {
          existingIdx = messages.findIndex(
            (m) => m.role === 'assistant' && (m.id.startsWith('temp-asst-') || m.status === 'streaming')
          );
        }

        if (existingIdx >= 0) {
          const target = messages[existingIdx];
          const steps = [...(target.steps || [])];
          const stepIdx = steps.findIndex((s) => s.stepIndex === data.step.stepIndex);

          if (stepIdx >= 0) {
            steps[stepIdx] = data.step;
          } else {
            steps.push(data.step);
          }

          messages[existingIdx] = {
            ...target,
            id: data.messageId,
            conversation_id: data.conversationId,
            status: 'streaming',
            steps
          };
        } else {
          messages.push({
            id: data.messageId,
            conversation_id: data.conversationId,
            role: 'assistant',
            content: '',
            created_at: Date.now(),
            status: 'streaming',
            steps: [data.step]
          });
        }

        return { ...prev, messages };
      });
    });

    // 4. Done
    const unsubDone = wsClient.on('done', (data) => {
      if (data.conversationId && data.conversationId !== selectedConversationId) {
        if (selectedProjectId) loadConversations(selectedProjectId, { silent: true });
        return;
      }
      if (conversationDetailRef.current?.id === selectedConversationId) {
        setIsLoadingConversationDetail(false);
      }
      if (lastPromptSentRef.current?.convId === data.conversationId) {
        lastPromptSentRef.current = null;
      }
      setIsRunning(false);
      setActiveAssistantMsgId(null);

      notifyAgentTurnDone({
        projectName: selectedProject?.name,
        conversationTitle: conversationDetail?.title,
        snippet: data.finalContent
      });

      setConversationDetail((prev) => {
        if (!prev) return prev;
        const messages = prev.messages.map((m) => {
          if (m.id === data.messageId || m.id.startsWith('temp-asst-')) {
            const steps = m.steps?.map((s) => (s.status === 'active' ? { ...s, status: 'done' as const } : s));
            return {
              ...m,
              id: data.messageId,
              content: data.finalContent ?? m.content,
              status: 'done' as const,
              engine: data.engine || m.engine,
              model: data.model || m.model,
              tokenUsage: data.tokenUsage ?? m.tokenUsage,
              steps
            };
          }
          return m;
        });
        return { ...prev, isRunning: false, messages };
      });

      if (selectedProjectId) {
        loadConversations(selectedProjectId, { silent: true });
      }
      loadAllSessions({ silent: true });
      if (data.isQuotaError && currentUser?.isSuperAdmin) {
        showComposerNotice(
          'error',
          'Лимит активного аккаунта исчерпан. Переключите аккаунт в Админ → Аккаунты или в меню лимитов сверху.',
          8000
        );
      }
    });

    // 5. Stopped
    const unsubStopped = wsClient.on('stopped', (data) => {
      if (data.conversationId && data.conversationId !== selectedConversationId) {
        if (selectedProjectId) loadConversations(selectedProjectId, { silent: true });
        return;
      }
      if (conversationDetailRef.current?.id === selectedConversationId) {
        setIsLoadingConversationDetail(false);
      }
      setIsRunning(false);
      setActiveAssistantMsgId(null);

      if (data.securityAlert) {
        setSecurityError(data.securityAlert);
      }

      setConversationDetail((prev) => {
        if (!prev) return prev;
        const messages = prev.messages.map((m) => {
          if (m.id === data.messageId || m.id.startsWith('temp-asst-')) {
            return {
              ...m,
              id: data.messageId,
              content: data.finalContent ?? m.content,
              status: 'stopped' as const
            };
          }
          return m;
        });
        return { ...prev, isRunning: false, messages };
      });
      loadAllSessions({ silent: true });
    });

    // 5b. Error
    const unsubError = wsClient.on('error', (data) => {
      if (data.conversationId && data.conversationId !== selectedConversationId) {
        if (selectedProjectId) loadConversations(selectedProjectId, { silent: true });
        return;
      }
      if (conversationDetailRef.current?.id === selectedConversationId) {
        setIsLoadingConversationDetail(false);
      }
      setIsRunning(false);
      setActiveAssistantMsgId(null);

      setConversationDetail((prev) => {
        if (!prev) return prev;
        const messages = prev.messages.map((m) => {
          if (
            (data.messageId && m.id === data.messageId) ||
            m.id.startsWith('temp-asst-') ||
            (m.role === 'assistant' && m.status === 'streaming')
          ) {
            const steps = m.steps?.map((s) => (s.status === 'active' ? { ...s, status: 'done' as const } : s));
            const errText = data.finalContent ?? (data.error ? `⚠️ **Ошибка выполнения**: ${data.error}` : m.content);
            return {
              ...m,
              id: data.messageId || m.id,
              content: errText,
              status: 'error' as const,
              steps
            };
          }
          return m;
        });
        return { ...prev, isRunning: false, messages };
      });

      if (selectedProjectId) {
        loadConversations(selectedProjectId, { silent: true });
      }
      loadAllSessions({ silent: true });
      if (data.isQuotaError && currentUser?.isSuperAdmin) {
        showComposerNotice(
          'error',
          'Лимит активного аккаунта исчерпан. Переключите аккаунт в Админ → Аккаунты или в меню лимитов сверху.',
          8000
        );
      }
    });

    // 6. Project status (immediately transitions sessions between "Ждут вас" and "Активные")
    const unsubProjectStatus = wsClient.on('project_status', (data) => {
      const running = data.status === 'running';
      setProjects((prev) =>
        prev.map((p) =>
          p.id === data.projectId
            ? { ...p, hasRunningSession: running }
            : p
        )
      );

      setAllSessions((prev) => {
        const exists = prev.some((c) => c.id === data.conversationId);
        if (!exists) return prev;
        return prev.map((c) =>
          c.id === data.conversationId
            ? { ...c, isRunning: running, status: running ? 'running' : 'idle', updated_at: Date.now() }
            : c
        );
      });

      if (data.projectId === selectedProjectId) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === data.conversationId
              ? { ...c, isRunning: running, status: running ? 'running' : 'idle' }
              : c
          )
        );
      }
      loadAllSessions({ silent: true });
    });

    // 7. Conversation created
    const unsubConvCreated = wsClient.on('conversation_created', (data) => {
      if (data.projectId === selectedProjectId) {
        loadConversations(selectedProjectId, { silent: true }).then(() => {
          setSelectedConversationId(data.conversationId);
        });
      }
      loadAllSessions({ silent: true });
    });

    // 8. Conversation auto-titled / updated
    const unsubConvUpdated = wsClient.on('conversation_updated', (data) => {
      if (!data.conversationId || !data.title) return;
      setConversations((prev) =>
        prev.map((c) => (c.id === data.conversationId ? { ...c, title: data.title } : c))
      );
      setAllSessions((prev) =>
        prev.map((c) => (c.id === data.conversationId ? { ...c, title: data.title } : c))
      );
      setConversationDetail((prev) =>
        prev && prev.id === data.conversationId ? { ...prev, title: data.title } : prev
      );
    });

    // 9. Prompt Queue updated
    const unsubQueueUpdated = wsClient.on('queue_updated', (data) => {
      const nextQ = Array.isArray(data.queue) ? data.queue : [];
      syncConversationQueueCount(data.conversationId, nextQ.length);
      if (data.conversationId !== selectedConversationId) return;
      setQueuedTurns(nextQ);
    });

    // 10. Next queued turn auto-started by server
    const unsubQueuedTurnStarted = wsClient.on('queued_turn_started', (data) => {
      const nextQ = Array.isArray(data.queue) ? data.queue : [];
      syncConversationQueueCount(data.conversationId, nextQ.length);
      if (data.conversationId !== selectedConversationId) return;
      if (conversationDetailRef.current?.id === selectedConversationId) {
        setIsLoadingConversationDetail(false);
      }
      setQueuedTurns(nextQ);
      isRunningRef.current = true;
      setIsRunning(true);
      if (data.assistantMessageId) {
        setActiveAssistantMsgId(data.assistantMessageId);
      }
      setConversationDetail((prev) => {
        if (!prev || prev.id !== data.conversationId) return prev;
        const messages = [...prev.messages];
        const nowTs = Date.now();
        if (data.userMessageId && !messages.some((m) => m.id === data.userMessageId)) {
          messages.push({
            id: data.userMessageId,
            conversation_id: data.conversationId,
            role: 'user',
            content: data.displayPrompt || '',
            created_at: nowTs,
            status: 'done'
          });
        }
        if (data.assistantMessageId && !messages.some((m) => m.id === data.assistantMessageId)) {
          messages.push({
            id: data.assistantMessageId,
            conversation_id: data.conversationId,
            role: 'assistant',
            content: '',
            created_at: nowTs + 1,
            status: 'streaming',
            engine: data.engine || prev.engine,
            model: data.model || prev.model,
            steps: []
          });
        }
        return {
          ...prev,
          isRunning: true,
          ...(data.title ? { title: data.title } : {}),
          messages
        };
      });
      if (selectedProjectId) {
        loadConversations(selectedProjectId, { silent: true });
      }
      loadAllSessions({ silent: true });
      if (data.isQuotaError && currentUser?.isSuperAdmin) {
        showComposerNotice(
          'error',
          'Лимит активного аккаунта исчерпан. Переключите аккаунт в Админ → Аккаунты или в меню лимитов сверху.',
          8000
        );
      }
    });

    // 11. Queued turn failed to start
    const unsubQueueError = wsClient.on('queue_error', (data) => {
      const nextQ = Array.isArray(data.queue) ? data.queue : null;
      if (nextQ) {
        syncConversationQueueCount(data.conversationId, nextQ.length);
      }
      if (data.conversationId !== selectedConversationId) return;
      if (nextQ) {
        setQueuedTurns(nextQ);
      }
      showComposerNotice('error', data.error || 'Не удалось запустить задание из очереди', 6000);
    });

    // 12. Real-time session context token usage update
    const unsubContextUpdate = wsClient.on('context_update', (data) => {
      if (!data.conversationId || typeof data.contextTokens !== 'number') return;
      if (data.conversationId !== selectedConversationId) return;
      setConversationDetail((prev) =>
        prev && prev.id === data.conversationId
          ? { ...prev, context_tokens: data.contextTokens }
          : prev
      );
    });

    return () => {
      unsubSync();
      unsubDelta();
      unsubTool();
      unsubDone();
      unsubStopped();
      unsubError();
      unsubProjectStatus();
      unsubConvCreated();
      unsubConvUpdated();
      unsubQueueUpdated();
      unsubQueuedTurnStarted();
      unsubQueueError();
      unsubContextUpdate();
    };
  }, [selectedConversationId, selectedProjectId, isAuthenticated, loadConversations, loadConversationDetail, loadAllSessions]);

  // Reconcile state on tab wake / mobile unlock / network restore / WS reconnect
  useEffect(() => {
    if (!isAuthenticated) return;

    const resyncActiveState = () => {
      if (document.visibilityState === 'hidden') return;
      wsClient.ensureConnected();
      const now = Date.now();
      if (now - lastBuildCheckRef.current > 15_000) {
        lastBuildCheckRef.current = now;
        fetchHealthInfo().then((info) => handleIncomingBuildId(info?.buildId));
      }
      if (selectedConversationId && sendingConvIdRef.current !== selectedConversationId) {
        loadConversationDetail(selectedConversationId, { skipSubscribe: true, silent: true });
      }
      if (selectedProjectId) {
        loadConversations(selectedProjectId, { silent: true });
      }
    };

    const unsubConn = wsClient.on('connection_change', ({ connected }) => {
      if (connected) {
        if (selectedConversationId && sendingConvIdRef.current !== selectedConversationId) {
          loadConversationDetail(selectedConversationId, { skipSubscribe: true, silent: true });
        }
        if (selectedProjectId) {
          loadConversations(selectedProjectId, { silent: true });
        }
      }
    });

    document.addEventListener('visibilitychange', resyncActiveState);
    window.addEventListener('focus', resyncActiveState);
    window.addEventListener('online', resyncActiveState);

    return () => {
      unsubConn();
      document.removeEventListener('visibilitychange', resyncActiveState);
      window.removeEventListener('focus', resyncActiveState);
      window.removeEventListener('online', resyncActiveState);
    };
  }, [isAuthenticated, selectedConversationId, selectedProjectId, loadConversationDetail, loadConversations]);

  // Lightweight fallback HTTP reconciliation ONLY while UI thinks a task is running.
  // Guarantees the UI never stays stuck on "running" if a WS `done`/`stopped` frame was dropped.
  useEffect(() => {
    if (!isAuthenticated || !isRunning || !selectedConversationId) return;

    let cancelled = false;
    const pollId = setInterval(async () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      if (sendingConvIdRef.current === selectedConversationId) return;
      try {
        const detail = await fetchConversation(selectedConversationId, { silent: true });
        if (cancelled || !detail || sendingConvIdRef.current === selectedConversationId) return;

        if (!detail.isRunning) {
          // Process already finished on server -> reconcile full dialog & clear running spinner!
          setConversationDetail(detail);
          setIsRunning(false);
          setActiveAssistantMsgId(null);
          if (selectedProjectId) {
            loadConversations(selectedProjectId, { silent: true });
          }
          loadAllSessions({ silent: true });
        } else {
          // Still running: if WS missed updates while backgrounded, sync latest persisted content
          setConversationDetail((prev) => {
            if (!prev || prev.id !== detail.id) return detail;
            const prevLast = prev.messages[prev.messages.length - 1];
            const nextLast = detail.messages[detail.messages.length - 1];
            if (
              detail.messages.length > prev.messages.length ||
              ((nextLast?.content?.length || 0) > (prevLast?.content?.length || 0)) ||
              ((nextLast?.steps?.length || 0) > (prevLast?.steps?.length || 0))
            ) {
              return detail;
            }
            return prev;
          });
        }
      } catch {
        // ignore transient network glitches during background poll
      }
    }, 4000);

    return () => {
      cancelled = true;
      clearInterval(pollId);
    };
  }, [isAuthenticated, isRunning, selectedConversationId, selectedProjectId, loadConversations, loadAllSessions]);

  // Open any session from Desktop Sidebar or Mobile Sessions Inbox -> switches project & opens dialog
  const handleOpenSession = useCallback(
    (conv: Conversation) => {
      const isChatConv = conv.project_id === 'chat-general';
      if (isChatConv) {
        if (appMode !== 'chat') {
          setLastUserProjectId(selectedProjectId);
          setAppMode('chat');
        }
      } else {
        if (appMode !== 'projects') {
          setAppMode('projects');
        }
      }

      if (selectedProjectId !== conv.project_id) {
        pendingConversationIdRef.current = conv.id;
        setSelectedProjectId(conv.project_id);
      } else {
        setSelectedConversationId(conv.id);
      }
      setMobileView('chat');
    },
    [appMode, selectedProjectId]
  );

  // Create & open a new session in a specific project (from Mobile + FAB)
  const handleNewSessionInProject = useCallback(
    async (projectId: string) => {
      const isChatProj = projectId === 'chat-general';
      setAppMode(isChatProj ? 'chat' : 'projects');
      try {
        const conv = await createConversation(projectId, {
          title: isChatProj ? 'Новый чат' : 'Новый диалог'
        });
        pendingConversationIdRef.current = conv.id;
        setSelectedProjectId(projectId);
        setSelectedConversationId(conv.id);
        setMobileView('chat');
        loadConversations(projectId);
        loadAllSessions();
      } catch (err) {
        console.error('Failed to create session in project:', err);
      }
    },
    [loadConversations, loadAllSessions]
  );

  // Mode switcher handler (Projects vs AI Chat vs SuperAdmin Panel)
  const handleToggleAppMode = useCallback((mode: AppMode) => {
    if (mode === appMode) return;
    if (mode === 'admin' && !currentUser?.isSuperAdmin) return;
    if (mode === 'projects' && currentUser && !currentUser.isSuperAdmin && currentUser.accessScope === 'chat_only') return;
    if (mode === 'chat' && currentUser && !currentUser.isSuperAdmin && !currentUser.canUseChat) return;

    const prevMode = appMode;
    setAppMode(mode);
    if (mode === 'chat') {
      if (prevMode === 'projects' && selectedProjectId && selectedProjectId !== 'chat-general') {
        setLastUserProjectId(selectedProjectId);
      }
      setSelectedProjectId('chat-general');
      setMobileView('chat');
    } else if (mode === 'projects') {
      setSelectedProjectId(lastUserProjectId && lastUserProjectId !== 'chat-general' ? lastUserProjectId : null);
      setMobileView('sessions');
    } else if (mode === 'admin') {
      if (prevMode === 'projects' && selectedProjectId && selectedProjectId !== 'chat-general') {
        setLastUserProjectId(selectedProjectId);
      }
    }
  }, [appMode, selectedProjectId, lastUserProjectId, currentUser]);

  // Handle New Conversation
  const handleNewConversation = useCallback(async () => {
    const targetProjId = appMode === 'chat' ? 'chat-general' : selectedProjectId;
    if (!targetProjId) return;
    try {
      const conv = await createConversation(targetProjId, {
        title: appMode === 'chat' ? 'Новый чат' : undefined
      });
      await loadConversations(targetProjId);
      await loadAllSessions();
      setSelectedConversationId(conv.id);
      setMobileView('chat');
    } catch (err) {
      console.error('Failed to create new conversation:', err);
    }
  }, [appMode, selectedProjectId, loadConversations]);

  // Handle Create Worktree Conversation
  const handleCreateWorktreeConversation = useCallback(
    async ({ branchName, title }: { branchName: string; title: string }) => {
      if (!selectedProjectId) return;
      try {
        const conv = await createConversation(selectedProjectId, {
          title,
          useWorktree: true,
          branchName
        });
        await loadConversations(selectedProjectId);
        setSelectedConversationId(conv.id);
      } catch (err: any) {
        console.error('Failed to create worktree conversation:', err);
        throw err;
      }
    },
    [selectedProjectId, loadConversations]
  );

  // Handle Merge Worktree
  const handleMergeWorktree = useCallback(async () => {
    if (!selectedConversationId) return;
    await mergeWorktree(selectedConversationId);
    if (selectedProjectId) {
      await loadConversations(selectedProjectId);
      await loadConversationDetail(selectedConversationId);
    }
  }, [selectedConversationId, selectedProjectId, loadConversations, loadConversationDetail]);

  // Handle Discard Worktree
  const handleDiscardWorktree = useCallback(async () => {
    if (!selectedConversationId) return;
    await discardWorktree(selectedConversationId);
    if (selectedProjectId) {
      await loadConversations(selectedProjectId);
      await loadConversationDetail(selectedConversationId);
    }
  }, [selectedConversationId, selectedProjectId, loadConversations, loadConversationDetail]);

  // Handle Rename Conversation
  const handleRenameConversation = async (convId: string, newTitle: string) => {
    if (!newTitle.trim()) return;
    try {
      await renameConversation(convId, newTitle.trim());
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, title: newTitle.trim() } : c))
      );
      setAllSessions((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, title: newTitle.trim() } : c))
      );
      if (conversationDetail && conversationDetail.id === convId) {
        setConversationDetail((prev) => (prev ? { ...prev, title: newTitle.trim() } : prev));
      }
    } catch (err) {
      console.error('Failed to rename conversation:', err);
    }
  };

  // Handle Update Conversation Metadata (pin, archive, reviewed, rename)
  const handleUpdateConversationMeta = async (
    convId: string,
    patch: { title?: string; isPinned?: boolean; isArchived?: boolean; reviewed?: boolean }
  ) => {
    try {
      const res = await updateConversationMeta(convId, patch);
      const updated = res.conversation;
      const applyPatch = (c: Conversation): Conversation => {
        if (c.id !== convId) return c;
        return {
          ...c,
          ...(updated.title !== undefined ? { title: updated.title } : {}),
          isPinned: Boolean(updated.isPinned ?? updated.is_pinned),
          is_pinned: updated.isPinned || updated.is_pinned ? 1 : 0,
          isArchived: Boolean(updated.isArchived ?? updated.is_archived),
          is_archived: updated.isArchived || updated.is_archived ? 1 : 0,
          reviewedAt: updated.reviewedAt ?? updated.reviewed_at ?? null,
          reviewed_at: updated.reviewedAt ?? updated.reviewed_at ?? null
        };
      };
      const sortConvs = (list: Conversation[]) =>
        [...list].sort((a, b) => {
          const pinDiff = Number(Boolean(b.isPinned || b.is_pinned)) - Number(Boolean(a.isPinned || a.is_pinned));
          if (pinDiff !== 0) return pinDiff;
          return (b.updated_at || 0) - (a.updated_at || 0);
        });
      setConversations((prev) => sortConvs(prev.map(applyPatch)));
      setAllSessions((prev) => sortConvs(prev.map(applyPatch)));
      if (conversationDetail && conversationDetail.id === convId) {
        setConversationDetail((prev) => (prev ? { ...prev, ...applyPatch(prev) } : prev));
      }
    } catch (err) {
      console.error('Failed to update conversation metadata:', err);
    }
  };

  // Handle Delete Conversation
  const handleDeleteConversation = async (convId: string) => {
    try {
      await deleteConversation(convId);
      const remaining = conversations.filter((c) => c.id !== convId);
      setConversations(remaining);
      setAllSessions((prev) => prev.filter((c) => c.id !== convId));
      if (selectedConversationId === convId) {
        if (remaining.length > 0) {
          setSelectedConversationId(remaining[0].id);
        } else {
          setSelectedConversationId(null);
          setConversationDetail(null);
          setIsRunning(false);
          setActiveAssistantMsgId(null);
          wsClient.unsubscribe();
        }
      }
    } catch (err) {
      console.error('Failed to delete conversation:', err);
    }
  };

  // Global hotkeys (Ctrl+N, Ctrl+B, Escape)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Escape always closes open modals/overlays
      if (e.key === 'Escape') {
        setIsDirectoryPickerOpen(false);
        setIsProjectFilesOpen(false);
        setIsUpdateModalOpen(false);
        setIsImportSessionOpen(false);
        setIsMobileNavOpen(false);
        return;
      }

      // Ctrl+N or Cmd+N creates a new conversation in current project
      if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        if (selectedProjectId) {
          handleNewConversation();
        }
        return;
      }

      // Ctrl+B or Cmd+B toggles mobile navigation drawer
      if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        setIsMobileNavOpen((prev) => !prev);
        return;
      }

      // Ctrl+` or Cmd+` toggles embedded terminal drawer
      if ((e.ctrlKey || e.metaKey) && (e.key === '`' || e.key === '~')) {
        e.preventDefault();
        setIsTerminalOpen((prev) => !prev);
        return;
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [selectedProjectId, handleNewConversation]);

  // Handle Imported Terminal Session
  const handleImportedSession = useCallback(
    async (conv: Conversation) => {
      const targetProjId = conv.project_id || (appMode === 'chat' ? 'chat-general' : selectedProjectId);
      if (targetProjId) {
        await loadConversations(targetProjId);
      }
      await loadAllSessions();
      if (conv.engine && (conv.engine === 'gemini' || conv.engine === 'claude')) {
        setSelectedEngine(conv.engine);
      }
      setSelectedConversationId(conv.id);
      setMobileView('chat');
      await loadConversationDetail(conv.id);
    },
    [appMode, selectedProjectId, loadConversations, loadAllSessions, loadConversationDetail]
  );

  // Handle Send Prompt
  const handleSendPrompt = async (
    promptText: string,
    mode?: string,
    effort?: string,
    engine?: string,
    model?: string,
    secret?: SecretPayload | null,
    options?: {
      forceCurrentProject?: boolean;
      overrideProjectId?: string;
      overrideConversationId?: string | null;
      plannerModel?: string;
      executorModel?: string;
    }
  ): Promise<boolean> => {
    const effectiveMode = mode || selectedMode;
    const effectiveEffort = effort || selectedEffort;
    const effectiveEngine = engine || selectedEngine;
    const effectiveModel = model || selectedModel;
    const effectivePlannerModel = options?.plannerModel ?? selectedPlannerModel;
    const effectiveExecutorModel = options?.executorModel ?? selectedExecutorModel;

    const effectiveProjectId =
      options?.overrideProjectId || (appMode === 'chat' ? 'chat-general' : selectedProjectId);
    if (!effectiveProjectId) return false;
    setSecurityError(null);

    // Build safe masked display text optimistically — NEVER place secret.value in UI state
    const hasSecret = Boolean(secret && secret.value);
    const cleanLabel = secret?.label?.trim() || '';
    const maskedBadge = cleanLabel
      ? `🔒 [Секрет передан агенту: ${cleanLabel} = ••••••••]`
      : `🔒 [Секрет передан агенту: ••••••••]`;
    const optimisticDisplayText = hasSecret
      ? promptText.trim()
        ? `${promptText.trim()}\n\n${maskedBadge}`
        : maskedBadge
      : promptText;

    // If no conversation currently selected, pre-allocate a clean UUID so we can subscribe immediately
    const baseConvId =
      options && 'overrideConversationId' in options
        ? options.overrideConversationId
        : (selectedConversationId || conversationDetailRef.current?.id || null);
    const hadSelectedConversation = Boolean(baseConvId && conversations.some((c) => c.id === baseConvId));
    const targetConvId = baseConvId || crypto.randomUUID();
    const tempUserMsgId = 'temp-' + Date.now();
    const tempAssistantMsgId = 'temp-asst-' + Date.now();

    const engObj = availableEngines.find((e) => e.id === effectiveEngine);
    const optimisticModelLabel =
      engObj?.models.find((m) => m.id === effectiveModel)?.name || effectiveModel;

    // If this conversation is already running (or sending) a turn, enqueue on the server without disturbing the active stream!
    const isQueueingIntoActiveTurn = Boolean(
      (isRunningRef.current || (sendingConvIdRef.current && sendingConvIdRef.current === baseConvId)) &&
      baseConvId &&
      !options?.overrideProjectId
    );

    if (isQueueingIntoActiveTurn) {
      try {
        const res = await sendPrompt({
          projectId: effectiveProjectId,
          conversationId: targetConvId,
          prompt: promptText,
          secret: hasSecret ? secret : null,
          engine: effectiveEngine,
          model: effectiveModel,
          plannerModel: effectivePlannerModel,
          executorModel: effectiveExecutorModel,
          mode: effectiveMode,
          effort: effectiveEffort,
          forceCurrentProject: Boolean(options?.forceCurrentProject)
        });

        if (res.queued) {
          const nextQueue = Array.isArray(res.queue) ? res.queue : [];
          setQueuedTurns(nextQueue);
          syncConversationQueueCount(targetConvId, nextQueue.length);
          showComposerNotice('success', `Добавлено в очередь (#${nextQueue.length})`, 2600);
          return true;
        }

        // Edge case: the active turn finished milliseconds before POST arrived, so server started this turn immediately
        const resolvedConvId = res.conversationId || targetConvId;
        lastPromptSentRef.current = { convId: resolvedConvId, ts: Date.now() };
        isRunningRef.current = true;
        setIsRunning(true);
        if (res.assistantMessageId) {
          setActiveAssistantMsgId(res.assistantMessageId);
        }
        setConversationDetail((prev) => {
          if (!prev || prev.id !== resolvedConvId) return prev;
          const messages = [...prev.messages];
          const nowTs = Date.now();
          if (res.userMessageId && !messages.some((m) => m.id === res.userMessageId)) {
            messages.push({
              id: res.userMessageId,
              conversation_id: resolvedConvId,
              role: 'user',
              content: res.displayPrompt || optimisticDisplayText,
              created_at: nowTs,
              status: 'done'
            });
          }
          if (res.assistantMessageId && !messages.some((m) => m.id === res.assistantMessageId)) {
            messages.push({
              id: res.assistantMessageId,
              conversation_id: resolvedConvId,
              role: 'assistant',
              content: '',
              created_at: nowTs + 1,
              status: 'streaming',
              engine: res.engine || effectiveEngine,
              model: res.modelDisplayName || optimisticModelLabel,
              steps: []
            });
          }
          return { ...prev, isRunning: true, messages };
        });
        loadConversations(effectiveProjectId, { silent: true });
        loadAllSessions({ silent: true });
        return true;
      } catch (err: any) {
        console.error('Error queueing prompt:', err);
        if (err.isProjectMismatch && err.suggestedProject && err.currentProject) {
          setProjectMismatchState({
            info: {
              reason: err.message,
              currentProject: err.currentProject,
              suggestedProject: err.suggestedProject,
              matchedSignals: Array.isArray(err.matchedSignals) ? err.matchedSignals : [],
              confidence: err.confidence
            },
            pendingSend: {
              promptText,
              mode: effectiveMode,
              effort: effectiveEffort,
              engine: effectiveEngine,
              model: effectiveModel,
              plannerModel: effectivePlannerModel,
              executorModel: effectiveExecutorModel,
              secret: hasSecret ? secret : null
            }
          });
        } else if (err.isSecurityBlock) {
          setSecurityError(err.message);
          if (promptText) setRestoredDraft({ id: Date.now(), text: promptText });
        } else {
          showComposerNotice('error', `Ошибка добавления в очередь: ${err.message || 'Ошибка сети'}`, 5000);
          if (promptText) setRestoredDraft({ id: Date.now(), text: promptText });
        }
        return false;
      }
    }

    // Mark this conversation as actively sending BEFORE subscribing WS or changing selection
    // so premature sync_state(isRunning:false) or stale GET /api/conversations/:id cannot wipe the prompt.
    sendingConvIdRef.current = targetConvId;
    lastPromptSentRef.current = { convId: targetConvId, ts: Date.now() };
    detailFetchSeqRef.current += 1;
    setIsLoadingConversationDetail(false);
    isRunningRef.current = true;
    setIsRunning(true);
    setActiveAssistantMsgId(tempAssistantMsgId);

    // Immediately subscribe WebSocket before network request to prevent dropped early events
    wsClient.subscribe(targetConvId);
    if (!baseConvId || baseConvId !== selectedConversationId) {
      setSelectedConversationId(targetConvId);
    }

    setConversationDetail((prev) => {
      const userMsg: Message = {
        id: tempUserMsgId,
        conversation_id: targetConvId,
        role: 'user',
        content: optimisticDisplayText,
        created_at: Date.now(),
        status: 'done'
      };

      const assistantMsg: Message = {
        id: tempAssistantMsgId,
        conversation_id: targetConvId,
        role: 'assistant',
        content: '',
        created_at: Date.now(),
        status: 'streaming',
        engine: effectiveEngine,
        model: optimisticModelLabel,
        steps: []
      };

      if (!prev || prev.id !== targetConvId) {
        return {
          id: targetConvId,
          project_id: effectiveProjectId,
          title: optimisticDisplayText.slice(0, 30) + '...',
          created_at: Date.now(),
          updated_at: Date.now(),
          status: 'running',
          isRunning: true,
          engine: effectiveEngine,
          model: effectiveModel,
          plannerModel: effectivePlannerModel,
          executorModel: effectiveExecutorModel,
          mode: effectiveMode,
          effort: effectiveEffort,
          messages: [userMsg, assistantMsg]
        };
      }

      return {
        ...prev,
        isRunning: true,
        engine: effectiveEngine,
        model: effectiveModel,
        plannerModel: effectivePlannerModel,
        executorModel: effectiveExecutorModel,
        mode: effectiveMode,
        effort: effectiveEffort,
        messages: [...prev.messages, userMsg, assistantMsg]
      };
    });

    try {
      const res = await sendPrompt({
        projectId: effectiveProjectId,
        conversationId: targetConvId,
        prompt: promptText,
        secret: hasSecret ? secret : null,
        engine: effectiveEngine,
        model: effectiveModel,
        plannerModel: effectivePlannerModel,
        executorModel: effectiveExecutorModel,
        mode: effectiveMode,
        effort: effectiveEffort,
        forceCurrentProject: Boolean(options?.forceCurrentProject)
      });

      if (sendingConvIdRef.current === targetConvId) {
        sendingConvIdRef.current = null;
      }

      const resolvedConvId = res.conversationId || targetConvId;
      lastPromptSentRef.current = { convId: resolvedConvId, ts: Date.now() };
      const finalUserText = res.displayPrompt || optimisticDisplayText;

      // Reconcile IDs immediately with server-assigned IDs (and guarantee messages exist even if wiped)
      if (res.assistantMessageId) {
        setActiveAssistantMsgId(res.assistantMessageId);
      }

      setConversationDetail((prev) => {
        const nowTs = Date.now();
        const fallbackUserMsg: Message = {
          id: res.userMessageId || tempUserMsgId,
          conversation_id: resolvedConvId,
          role: 'user',
          content: finalUserText,
          created_at: nowTs,
          status: 'done'
        };
        const fallbackAsstMsg: Message = {
          id: res.assistantMessageId || tempAssistantMsgId,
          conversation_id: resolvedConvId,
          role: 'assistant',
          content: '',
          created_at: nowTs + 1,
          status: 'streaming',
          engine: res.engine || effectiveEngine,
          model: res.modelDisplayName || optimisticModelLabel,
          steps: []
        };

        if (!prev || (prev.id !== targetConvId && prev.id !== resolvedConvId)) {
          return {
            id: resolvedConvId,
            project_id: effectiveProjectId,
            title: res.title || finalUserText.slice(0, 30) + '...',
            created_at: nowTs,
            updated_at: nowTs,
            status: 'running',
            isRunning: true,
            engine: res.engine || effectiveEngine,
            model: res.model || effectiveModel,
            mode: effectiveMode,
            effort: effectiveEffort,
            messages: [fallbackUserMsg, fallbackAsstMsg]
          };
        }

        let foundUser = false;
        let foundAsst = false;
        const messages = prev.messages.map((m) => {
          if (m.id === tempUserMsgId || (res.userMessageId && m.id === res.userMessageId)) {
            foundUser = true;
            return {
              ...m,
              id: res.userMessageId || m.id,
              conversation_id: resolvedConvId,
              content: m.content || finalUserText
            };
          }
          if (m.id === tempAssistantMsgId || (res.assistantMessageId && m.id === res.assistantMessageId)) {
            foundAsst = true;
            return {
              ...m,
              id: res.assistantMessageId || m.id,
              conversation_id: resolvedConvId,
              engine: res.engine || m.engine,
              model: res.modelDisplayName || m.model
            };
          }
          return m;
        });

        if (!foundUser) {
          if (foundAsst) {
            const asstIdx = messages.findIndex(
              (m) => m.id === (res.assistantMessageId || tempAssistantMsgId)
            );
            if (asstIdx >= 0) {
              messages.splice(asstIdx, 0, fallbackUserMsg);
            } else {
              messages.push(fallbackUserMsg);
            }
          } else {
            messages.push(fallbackUserMsg);
          }
        }
        if (!foundAsst) {
          messages.push(fallbackAsstMsg);
        }

        return {
          ...prev,
          id: resolvedConvId,
          ...(res.title ? { title: res.title } : {}),
          messages
        };
      });

      if (res.title && resolvedConvId) {
        setConversations((prev) =>
          prev.map((c) => (c.id === resolvedConvId ? { ...c, title: res.title } : c))
        );
        setAllSessions((prev) =>
          prev.map((c) => (c.id === resolvedConvId ? { ...c, title: res.title } : c))
        );
      }

      if (resolvedConvId !== targetConvId) {
        setSelectedConversationId(resolvedConvId);
        wsClient.subscribe(resolvedConvId);
      }
      loadConversations(effectiveProjectId, { silent: true });
      loadAllSessions({ silent: true });
      // Refresh user quota counters right after sending a prompt
      checkAuth().then((authRes) => {
        if (authRes.usage) setUserUsage(authRes.usage);
      }).catch(() => {});
      return true;
    } catch (err: any) {
      console.error('Error sending prompt:', err);
      if (sendingConvIdRef.current === targetConvId) {
        sendingConvIdRef.current = null;
      }
      if (lastPromptSentRef.current?.convId === targetConvId) {
        lastPromptSentRef.current = null;
      }
      isRunningRef.current = false;
      setIsRunning(false);
      setActiveAssistantMsgId(null);

      // Revert optimistic messages if rejected by security or project scope guard
      if (!hadSelectedConversation) {
        setSelectedConversationId(null);
        setConversationDetail(null);
        wsClient.unsubscribe();
      } else {
        setConversationDetail((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            isRunning: false,
            messages: prev.messages.filter(
              (m) => m.id !== tempUserMsgId && m.id !== tempAssistantMsgId
            )
          };
        });
      }

      if (err.isProjectMismatch && err.suggestedProject && err.currentProject) {
        setProjectMismatchState({
          info: {
            reason: err.message,
            currentProject: err.currentProject,
            suggestedProject: err.suggestedProject,
            matchedSignals: Array.isArray(err.matchedSignals) ? err.matchedSignals : [],
            confidence: err.confidence
          },
          pendingSend: {
            promptText,
            mode: effectiveMode,
            effort: effectiveEffort,
            engine: effectiveEngine,
            model: effectiveModel,
            plannerModel: effectivePlannerModel,
            executorModel: effectiveExecutorModel,
            secret: hasSecret ? secret : null
          }
        });
      } else if (err.isSecurityBlock) {
        setSecurityError(err.message);
      } else {
        showComposerNotice('error', `Ошибка при отправке: ${err.message || 'Ошибка сети'}`, 5000);
      }
      return false;
    }
  };

  // Project Mismatch Modal actions
  const handleMismatchSwitchAndSend = useCallback(() => {
    if (!projectMismatchState) return;
    const { info, pendingSend } = projectMismatchState;
    const targetProjectId = info.suggestedProject.id;
    reportUxTelemetry({
      category: 'project_guard',
      eventType: 'preflight_switch',
      projectId: info.currentProject?.id || selectedProjectId || null,
      conversationId: selectedConversationId || null,
      sourceBranch: 'preflight',
      details: {
        suggestedProjectId: targetProjectId,
        suggestedProjectName: info.suggestedProject.name,
        matchedSignals: info.matchedSignals || [],
        confidence: info.confidence || null
      }
    });
    const newConvId = crypto.randomUUID();
    setProjectMismatchState(null);
    pendingConversationIdRef.current = newConvId;
    setAppMode('projects');
    setSelectedProjectId(targetProjectId);
    setMobileView('chat');
    setConversationDetail(null);
    handleSendPrompt(
      pendingSend.promptText,
      pendingSend.mode,
      pendingSend.effort,
      pendingSend.engine,
      pendingSend.model,
      pendingSend.secret,
      {
        overrideProjectId: targetProjectId,
        overrideConversationId: newConvId,
        forceCurrentProject: true,
        plannerModel: pendingSend.plannerModel,
        executorModel: pendingSend.executorModel
      }
    );
  }, [projectMismatchState]);

  const handleMismatchForceCurrent = useCallback(() => {
    if (!projectMismatchState) return;
    const { info, pendingSend } = projectMismatchState;
    reportUxTelemetry({
      category: 'project_guard',
      eventType: 'preflight_force',
      projectId: info.currentProject?.id || selectedProjectId || null,
      conversationId: selectedConversationId || null,
      sourceBranch: 'preflight',
      details: {
        suggestedProjectId: info.suggestedProject?.id || null,
        suggestedProjectName: info.suggestedProject?.name || null,
        matchedSignals: info.matchedSignals || [],
        confidence: info.confidence || null
      }
    });
    setProjectMismatchState(null);
    handleSendPrompt(
      pendingSend.promptText,
      pendingSend.mode,
      pendingSend.effort,
      pendingSend.engine,
      pendingSend.model,
      pendingSend.secret,
      {
        forceCurrentProject: true,
        plannerModel: pendingSend.plannerModel,
        executorModel: pendingSend.executorModel
      }
    );
  }, [projectMismatchState]);

  const handleMismatchCancel = useCallback(() => {
    if (!projectMismatchState) return;
    const { info, pendingSend } = projectMismatchState;
    reportUxTelemetry({
      category: 'project_guard',
      eventType: 'preflight_cancel',
      projectId: info.currentProject?.id || selectedProjectId || null,
      conversationId: selectedConversationId || null,
      sourceBranch: 'preflight',
      details: {
        suggestedProjectId: info.suggestedProject?.id || null,
        matchedSignals: info.matchedSignals || []
      }
    });
    const draftText = pendingSend.promptText;
    setProjectMismatchState(null);
    if (draftText) {
      setRestoredDraft({ id: Date.now(), text: draftText });
    }
  }, [projectMismatchState]);

  // Prompt Queue management callbacks
  const handleRemoveQueuedTurn = useCallback(async (itemId: string) => {
    if (!selectedConversationId) return;
    try {
      const res = await removeQueuedTurn(selectedConversationId, itemId);
      setQueuedTurns(Array.isArray(res.queue) ? res.queue : []);
    } catch (err) {
      console.error('Failed to remove queued turn:', err);
    }
  }, [selectedConversationId]);

  const handleEditQueuedTurn = useCallback(async (item: QueuedTurn) => {
    if (!selectedConversationId) return;
    try {
      const res = await removeQueuedTurn(selectedConversationId, item.id);
      setQueuedTurns(Array.isArray(res.queue) ? res.queue : []);
      if (item.prompt) {
        setRestoredDraft({ id: Date.now(), text: item.prompt });
      }
    } catch (err) {
      console.error('Failed to edit queued turn:', err);
    }
  }, [selectedConversationId]);

  const handleMoveQueuedTurn = useCallback(async (itemId: string, direction: 'up' | 'down' | 'top') => {
    if (!selectedConversationId) return;
    try {
      const res = await moveQueuedTurn(selectedConversationId, itemId, direction);
      setQueuedTurns(Array.isArray(res.queue) ? res.queue : []);
    } catch (err) {
      console.error('Failed to move queued turn:', err);
    }
  }, [selectedConversationId]);

  const handleClearQueue = useCallback(async () => {
    if (!selectedConversationId) return;
    try {
      await clearQueuedTurns(selectedConversationId);
      setQueuedTurns([]);
    } catch (err) {
      console.error('Failed to clear queue:', err);
    }
  }, [selectedConversationId]);

  const handleRunNextQueuedTurn = useCallback(async () => {
    if (!selectedConversationId) return;
    try {
      const res = await runNextQueuedTurn(selectedConversationId);
      if (Array.isArray(res.queue)) {
        setQueuedTurns(res.queue);
      }
      if (res.started) {
        isRunningRef.current = true;
        setIsRunning(true);
        if (res.assistantMessageId) {
          setActiveAssistantMsgId(res.assistantMessageId);
        }
        setConversationDetail((prev) => {
          if (!prev || prev.id !== selectedConversationId) return prev;
          const messages = [...prev.messages];
          const nowTs = Date.now();
          if (res.userMessageId && !messages.some((m) => m.id === res.userMessageId)) {
            messages.push({
              id: res.userMessageId,
              conversation_id: selectedConversationId,
              role: 'user',
              content: res.displayPrompt || '',
              created_at: nowTs,
              status: 'done'
            });
          }
          if (res.assistantMessageId && !messages.some((m) => m.id === res.assistantMessageId)) {
            messages.push({
              id: res.assistantMessageId,
              conversation_id: selectedConversationId,
              role: 'assistant',
              content: '',
              created_at: nowTs + 1,
              status: 'streaming',
              engine: res.engine || prev.engine,
              model: res.modelDisplayName || prev.model,
              steps: []
            });
          }
          return { ...prev, isRunning: true, messages };
        });
      }
    } catch (err: any) {
      console.error('Failed to run next queued turn:', err);
      showComposerNotice('error', `Не удалось запустить задание: ${err.message || 'Ошибка'}`, 5000);
    }
  }, [selectedConversationId, showComposerNotice]);

  // Handle Stop (self-healing: always reconciles with server even if process already finished)
  const handleStop = async () => {
    if (!selectedConversationId) return;
    try {
      await stopConversation(selectedConversationId);
    } catch (err) {
      console.error('Error stopping conversation:', err);
    } finally {
      await loadConversationDetail(selectedConversationId, { skipSubscribe: true, silent: true });
      if (selectedProjectId) {
        loadConversations(selectedProjectId, { silent: true });
      }
    }
  };

  const handleLogout = async () => {
    wsClient.disconnect();
    try {
      await logout();
    } catch {
      // ignore network error during logout; token is cleared in finally
    }
    setIsProfileModalOpen(false);
    setIsMobileNavOpen(false);
    setIsTerminalOpen(false);
    setIsPreviewOpen(false);
    setIsDirectoryPickerOpen(false);
    setIsProjectFilesOpen(false);
    setIsCreateWorktreeOpen(false);
    setIsNotificationModalOpen(false);
    setIsUpdateModalOpen(false);
    setIsImportSessionOpen(false);
    setCurrentUser(null);
    setUserUsage(null);
    setProjects([]);
    setChatProject(null);
    setIsProjectsLoaded(false);
    setSelectedProjectId(null);
    setLastUserProjectId(null);
    setConversations([]);
    setAllSessions([]);
    setSelectedConversationId(null);
    setConversationDetail(null);
    setIsRunning(false);
    setActiveAssistantMsgId(null);
    setSecurityError(null);
    setAppMode('projects');
    setMobileView('sessions');
    if (typeof window !== 'undefined' && (window.location.search || window.location.pathname !== '/')) {
      window.history.replaceState(null, '', '/');
    }
    setIsAuthenticated(false);
  };

  const splashTargetProgress =
    isAuthenticated === null
      ? 42
      : isAuthenticated === false
        ? 100
        : isLoadingProjects
          ? 78
          : 100;
  const isSplashReady =
    isAuthenticated === false || (isAuthenticated === true && !isLoadingProjects);

  if (isAuthenticated === null) {
    return (
      <AppSplashLoader
        targetProgress={splashTargetProgress}
        isReady={false}
      />
    );
  }

  if (isAuthenticated === false) {
    return (
      <>
        <LoginView
          onSuccess={() => {
            verifyAuth();
          }}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
        {!splashDismissed && (
          <AppSplashLoader
            targetProgress={100}
            isReady={true}
            onFinished={() => setSplashDismissed(true)}
          />
        )}
      </>
    );
  }

  const isReadOnlyProjects = Boolean(
    currentUser && !currentUser.isSuperAdmin && currentUser.projectRole === 'viewer' && appMode === 'projects'
  );
  const canUseTerminal = !currentUser || currentUser.isSuperAdmin || currentUser.canUseTerminal;
  const canUsePreview = !currentUser || currentUser.isSuperAdmin || currentUser.canUsePreviewProxy;
  const canManageProjects = !currentUser || currentUser.isSuperAdmin || currentUser.canManageProjects;
  const canImportCli = !currentUser || currentUser.isSuperAdmin || currentUser.canImportCliSessions;
  const canUseGitWrite = !currentUser || currentUser.isSuperAdmin || currentUser.canUseGitWrite;

  const handleProjectAdded = (newProject: Project) => {
    setProjects((prev) => [newProject, ...prev]);
    setSelectedProjectId(newProject.id);
  };

  const selectedProject = appMode === 'chat'
    ? (chatProject || {
        id: 'chat-general',
        name: 'AI Чат',
        path: '',
        description: 'Свободный диалог с выбранной AI-моделью',
        category: 'chat',
        gitBranch: null,
        conversationCount: conversations.length,
        hasRunningSession: isRunning,
        conversations,
        isSystemChat: true
      })
    : (projects.find((p) => p.id === selectedProjectId) || null);

  return (
    <div className="flex flex-col fixed inset-0 bg-white dark:bg-[#090a10] overflow-hidden font-sans transition-colors duration-200">
      {!splashDismissed && (
        <AppSplashLoader
          targetProgress={splashTargetProgress}
          isReady={isSplashReady}
          onFinished={() => setSplashDismissed(true)}
        />
      )}
      <GlobalLoadingBar />
      <UpdateReloadToast
        visible={Boolean(pendingBuildId)}
        isRunning={isRunning}
        onReload={() => window.location.reload()}
        onDismiss={() => {
          dismissedBuildIdRef.current = pendingBuildId;
          setPendingBuildId(null);
        }}
      />
      <TopBar
        appMode={appMode}
        onToggleAppMode={handleToggleAppMode}
        isSidebarCollapsed={isSidebarCollapsed}
        onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
        onOpenMobileSidebar={() => setIsMobileNavOpen(true)}
        theme={theme}
        onToggleTheme={toggleTheme}
        isConnected={isConnected}
        versionInfo={versionInfo}
        onOpenUpdateModal={() => setIsUpdateModalOpen(true)}
        onOpenNotificationSettings={() => setIsNotificationModalOpen(true)}
        onOpenProfile={() => {
          if (appMode !== 'profile' && appMode !== 'admin') {
            lastNonProfileModeRef.current = appMode === 'chat' ? 'chat' : 'projects';
            setMeTab('profile');
            setAppMode('profile');
          } else if (meTab !== 'profile') {
            setMeTab('profile');
          } else {
            setAppMode(lastNonProfileModeRef.current || 'projects');
          }
        }}
        onNewChat={appMode === 'chat' ? handleNewConversation : undefined}
        chatTitle={appMode === 'chat' ? (conversationDetail?.title || null) : null}
        currentUser={currentUser}
        userUsage={userUsage}
        usageRefreshKey={usageRefreshKey}
        onOpenAdminAccounts={() => {
          if (appMode !== 'profile' && appMode !== 'admin') {
            lastNonProfileModeRef.current = appMode === 'chat' ? 'chat' : 'projects';
          }
          setMeTab('accounts');
          setAppMode('profile');
        }}
        onAccountSwitched={() => {
          fetchEngines(true, appMode === 'chat' ? 'chat' : 'projects')
            .then((list) => setAvailableEngines(list))
            .catch(() => {});
        }}
      />

      {appMode === 'profile' || appMode === 'admin' ? (
        <AccountHubPage
          currentUser={currentUser}
          activeTab={currentUser?.isSuperAdmin ? meTab : 'profile'}
          onTabChange={(nextTab) => setMeTab(nextTab)}
          onBack={() => setAppMode(lastNonProfileModeRef.current || 'projects')}
          onLogout={handleLogout}
          onUserUpdated={() => verifyAuth()}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenNotificationSettings={() => setIsNotificationModalOpen(true)}
          onConnectToSession={(conv) => {
            if (conv.projectId === 'chat-general') {
              setAppMode('chat');
            } else {
              setAppMode('projects');
              setSelectedProjectId(conv.projectId);
            }
            setSelectedConversationId(conv.id);
            setMobileView('chat');
            const targetHref = buildSessionHref(conv.agyId || conv.id);
            if (window.location.pathname !== targetHref) {
              window.history.pushState({}, '', targetHref);
            }
          }}
          onAccountActivated={() => {
            setUsageRefreshKey((k) => k + 1);
            fetchEngines(true, lastNonProfileModeRef.current === 'chat' ? 'chat' : 'projects')
              .then((list) => setAvailableEngines(list))
              .catch(() => {});
          }}
        />
      ) : (
      <div className="flex flex-1 min-h-0 overflow-hidden">
      <Sidebar
        projects={projects}
        selectedProjectId={selectedProjectId}
        onSelectProject={(projId) => {
          setSelectedProjectId(projId);
          setMobileView('sessions');
        }}
        conversations={conversations}
        allSessions={allSessions}
        selectedConversationId={selectedConversationId}
        onSelectConversation={(convId) => {
          setSelectedConversationId(convId);
          setMobileView('chat');
        }}
        onOpenSession={handleOpenSession}
        onNewConversation={handleNewConversation}
        onRenameConversation={handleRenameConversation}
        onUpdateConversationMeta={handleUpdateConversationMeta}
        onDeleteConversation={handleDeleteConversation}
        isOpenMobile={isMobileNavOpen}
        onCloseMobile={() => setIsMobileNavOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onOpenDirectoryPicker={canManageProjects ? () => setIsDirectoryPickerOpen(true) : undefined}
        onOpenImportSession={canImportCli ? () => setIsImportSessionOpen(true) : undefined}
        onOpenCreateWorktree={canUseGitWrite ? () => setIsCreateWorktreeOpen(true) : undefined}
        appMode={appMode === 'chat' ? 'chat' : 'projects'}
        isLoadingProjects={isLoadingProjects}
        isLoadingConversations={isLoadingConversations}
        scope={sessionsScope}
        onScopeChange={setSessionsScope}
      />

      {/* Mobile full-screen Project-Scoped Sessions Inbox (hidden on md+ where Sidebar handles it) */}
      {mobileView === 'sessions' && (
        <div className="flex-1 flex flex-col min-w-0 min-h-0 md:hidden">
          <SessionsInbox
            project={selectedProject}
            projects={projects}
            sessions={conversations}
            allSessions={allSessions}
            selectedConversationId={selectedConversationId}
            scope={sessionsScope}
            onScopeChange={setSessionsScope}
            onSelectProject={(projId) => {
              setAppMode('projects');
              setSelectedProjectId(projId);
            }}
            onOpenSession={handleOpenSession}
            onRenameConversation={handleRenameConversation}
            onUpdateConversationMeta={handleUpdateConversationMeta}
            onDeleteConversation={handleDeleteConversation}
            onNewSession={handleNewConversation}
            onOpenImportSession={canImportCli ? () => setIsImportSessionOpen(true) : undefined}
            onOpenDirectoryPicker={canManageProjects ? () => setIsDirectoryPickerOpen(true) : undefined}
            isLoading={isLoadingConversations || isLoadingProjects}
          />
        </div>
      )}

      {/* Dialog View: Always visible on md+, visible on mobile when a session is opened */}
      <div className={`flex-1 flex flex-col min-w-0 min-h-0 ${mobileView === 'sessions' ? 'hidden md:flex' : 'flex'}`}>
      <ChatArea
        project={selectedProject}
        projects={projects}
        onSelectProject={(projId) => {
          setSelectedProjectId(projId);
          setMobileView('chat');
        }}
        conversation={conversationDetail}
        isLoadingConversation={
          isLoadingConversationDetail && conversationDetail?.id !== selectedConversationId
        }
        isRunning={isRunning}
        onSendPrompt={handleSendPrompt}
        onStop={handleStop}
        onNewConversation={handleNewConversation}
        onOpenChatMode={currentUser?.canUseChat !== false ? () => handleToggleAppMode('chat') : undefined}
        activeAssistantMessageId={activeAssistantMsgId}
        securityError={securityError}
        onDismissSecurityError={() => setSecurityError(null)}
        onOpenMobile={() => setIsMobileNavOpen(true)}
        onBackToSessions={() => {
          setSelectedConversationId(null);
          setConversationDetail(null);
          setMobileView('sessions');
        }}
        onOpenProjectFiles={() => setIsProjectFilesOpen(true)}
        onMergeWorktree={canUseGitWrite ? handleMergeWorktree : undefined}
        onDiscardWorktree={canUseGitWrite ? handleDiscardWorktree : undefined}
        onToggleTerminal={canUseTerminal ? () => setIsTerminalOpen((prev) => !prev) : undefined}
        isTerminalOpen={isTerminalOpen}
        onTogglePreview={canUsePreview ? () => setIsPreviewOpen((prev) => !prev) : undefined}
        isPreviewOpen={isPreviewOpen}
        onOpenPm2Logs={
          currentUser?.isSuperAdmin || canUseTerminal
            ? () => setIsPm2LogsOpen(true)
            : undefined
        }
        isChatMode={appMode === 'chat'}
        isReadOnlyMode={isReadOnlyProjects}
        scrollTrigger={mobileView}
        availableEngines={availableEngines}
        selectedEngine={selectedEngine}
        selectedModel={selectedModel}
        selectedPlannerModel={selectedPlannerModel}
        selectedExecutorModel={selectedExecutorModel}
        selectedMode={isReadOnlyProjects ? 'plan' : selectedMode}
        selectedEffort={selectedEffort}
        onEngineChange={handleEngineChange}
        onModelChange={setSelectedModel}
        onPlannerModelChange={setSelectedPlannerModel}
        onExecutorModelChange={setSelectedExecutorModel}
        onModeChange={setSelectedMode}
        onEffortChange={setSelectedEffort}
        onRefreshEngines={() => loadEngines(true, appMode === 'chat' ? 'chat' : 'projects')}
        isRefreshingEngines={isRefreshingEngines}
        restoredDraft={restoredDraft}
        queuedTurns={queuedTurns}
        onRemoveQueuedTurn={handleRemoveQueuedTurn}
        onEditQueuedTurn={handleEditQueuedTurn}
        onMoveQueuedTurn={handleMoveQueuedTurn}
        onClearQueue={handleClearQueue}
        onRunNextQueuedTurn={handleRunNextQueuedTurn}
        composerNotice={composerNotice}
        onDismissComposerNotice={() => setComposerNotice(null)}
        onOpenAdminAccounts={
          currentUser?.isSuperAdmin
            ? () => {
                lastNonProfileModeRef.current = appMode === 'chat' ? 'chat' : 'projects';
                setMeTab('accounts');
                setAppMode('profile');
              }
            : undefined
        }
      />
      </div>
      </div>
      )}

      <TerminalDrawer
        isOpen={isTerminalOpen}
        onClose={() => setIsTerminalOpen(false)}
        cwd={conversationDetail?.worktree_path || selectedProject?.path}
        projectName={selectedProject?.name}
        serverId={selectedProject?.serverId ?? null}
        serverName={selectedProject?.serverName ?? null}
        theme={theme}
      />

      <WebPreviewDrawer
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        projectId={selectedProject?.id ?? null}
        projectName={selectedProject?.name}
        serverId={selectedProject?.serverId ?? null}
        serverName={selectedProject?.serverName ?? null}
      />

      <DirectoryPickerModal
        isOpen={isDirectoryPickerOpen}
        onClose={() => setIsDirectoryPickerOpen(false)}
        onProjectAdded={handleProjectAdded}
      />

      <ProjectFileExplorerModal
        project={selectedProject}
        worktreePath={conversationDetail?.worktree_path}
        worktreeBranch={conversationDetail?.worktree_branch}
        isOpen={isProjectFilesOpen}
        onClose={() => setIsProjectFilesOpen(false)}
        onInsertIntoComposer={(snippet) => {
          setRestoredDraft({ id: Date.now() + Math.random(), text: snippet, mode: 'append' });
          setIsProjectFilesOpen(false);
          setMobileView('chat');
        }}
      />

      <Pm2LogsDrawer
        isOpen={isPm2LogsOpen}
        onClose={() => setIsPm2LogsOpen(false)}
        projectId={selectedProject?.id ?? null}
        projectName={selectedProject?.name}
        serverId={selectedProject?.serverId ?? null}
        serverName={selectedProject?.serverName ?? null}
        onSendErrorToAgent={(snippet) => {
          setRestoredDraft({ id: Date.now() + Math.random(), text: snippet, mode: 'append' });
          setIsPm2LogsOpen(false);
          setMobileView('chat');
        }}
      />

      <CreateWorktreeModal
        isOpen={isCreateWorktreeOpen}
        onClose={() => setIsCreateWorktreeOpen(false)}
        onSubmit={handleCreateWorktreeConversation}
        projectName={selectedProject?.name}
      />

      <UpdateModal
        isOpen={isUpdateModalOpen}
        onClose={() => setIsUpdateModalOpen(false)}
        onVersionUpdated={() => {
          fetchVersionInfo(true).then(setVersionInfo).catch(() => {});
        }}
      />

      <NotificationSettingsModal
        isOpen={isNotificationModalOpen}
        onClose={() => setIsNotificationModalOpen(false)}
      />

      <ImportSessionModal
        isOpen={isImportSessionOpen}
        project={selectedProject}
        onClose={() => setIsImportSessionOpen(false)}
        onImported={handleImportedSession}
      />

      <ProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        onLogout={handleLogout}
        onUserUpdated={() => verifyAuth()}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenNotificationSettings={() => {
          setIsProfileModalOpen(false);
          setIsNotificationModalOpen(true);
        }}
      />

      <ProjectMismatchModal
        mismatch={projectMismatchState?.info || null}
        promptPreview={projectMismatchState?.pendingSend.promptText || ''}
        onSwitchAndSend={handleMismatchSwitchAndSend}
        onForceCurrent={handleMismatchForceCurrent}
        onCancel={handleMismatchCancel}
      />
    </div>
  );
};
