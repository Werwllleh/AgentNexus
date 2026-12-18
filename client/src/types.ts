export interface Project {
  id: string;
  name: string;
  path: string;
  serverId?: string;
  isRemote?: boolean;
  serverName?: string;
  serverHost?: string;
  serverStatus?: string;
  serverRevoked?: boolean;
  description?: string;
  category?: string;
  gitBranch: string | null;
  conversationCount: number;
  hasRunningSession: boolean;
  conversations: Conversation[];
  isSystemChat?: boolean;
}

export interface ProjectMismatchTarget {
  id: string;
  name: string;
  path: string;
  description?: string;
}

export interface ProjectMismatchInfo {
  reason: string;
  currentProject: ProjectMismatchTarget;
  suggestedProject: ProjectMismatchTarget;
  matchedSignals: string[];
  confidence?: 'high' | 'medium';
}

export type AppMode = 'projects' | 'chat' | 'admin' | 'profile';
export type AdminTab = 'users' | 'accounts' | 'servers' | 'gateway' | 'sessions' | 'stats' | 'audit';
export type MeTab = 'profile' | AdminTab;

export interface DraftAttachmentMeta {
  id: string;
  name: string;
  size: number;
  isImage: boolean;
  isText: boolean;
  uploadedUrl: string;
  serverPath: string;
  preview?: string | null;
  mimeType?: string;
}

export type AccessScope = 'chat_only' | 'selected_projects' | 'all_projects';
export type ProjectRole = 'viewer' | 'developer';

export interface ModelPolicy {
  chatMode: 'hydrogen_default' | 'all' | 'custom';
  chatModels: string[];
  projectMode: 'all' | 'custom';
  projectModels: string[];
  allowedEngines: string[];
}

export interface UserUsageCounts {
  daily: number;
  weekly: number;
  monthly: number;
  total: number;
}

export interface BotInfo {
  configured: boolean;
  running?: boolean;
  username: string | null;
  firstName: string | null;
  lastError?: string | null;
}

export interface AuthUser {
  id: string;
  role: 'superadmin' | 'member';
  isSuperAdmin: boolean;
  displayName: string;
  telegramUsername: string | null;
  telegramConnected: boolean;
  status: 'invited' | 'active' | 'blocked' | 'expired';
  accessScope: AccessScope;
  allowedProjects: string[];
  projectRole: ProjectRole;
  canUseChat: boolean;
  canUseTerminal: boolean;
  canUseGitWrite: boolean;
  canManageProjects: boolean;
  canViewServerMetrics: boolean;
  canImportCliSessions: boolean;
  canUsePreviewProxy: boolean;
  modelPolicy: ModelPolicy;
  dailyRequestLimit: number | null;
  weeklyRequestLimit: number | null;
  maxConcurrentSessions: number;
  expiresAt: number | null;
  telegramNotifications: boolean;
  rolePreset: string;
  createdAt: number;
  lastLoginAt: number | null;
}

export interface AdminUser extends AuthUser {
  inviteLink?: string | null;
  inviteExpiresAt?: number | null;
  activeSessionsCount: number;
  usage: UserUsageCounts;
}

export interface RolePreset {
  id: string;
  name: string;
  description: string;
  access_scope: AccessScope;
  allowed_projects: string[];
  project_role: ProjectRole;
  can_use_chat: boolean;
  can_use_terminal: boolean;
  can_use_git_write: boolean;
  can_manage_projects: boolean;
  can_view_server_metrics: boolean;
  can_import_cli_sessions: boolean;
  can_use_preview_proxy: boolean;
  model_policy: ModelPolicy;
  daily_request_limit: number | null;
  weekly_request_limit: number | null;
  max_concurrent_sessions: number;
}

export interface ActiveWebSession {
  sessionId: string;
  userId: string;
  displayName: string;
  telegramUsername: string | null;
  role: string;
  ip: string;
  userAgent: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  isCurrent: boolean;
}

export interface RunningAgentSession {
  conversationId: string;
  projectId: string;
  projectName: string;
  userId: string;
  userDisplayName: string;
  userTelegramUsername: string | null;
  engine: string;
  model: string;
  startTime: number;
  lastActivityAt: number;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  ip: string;
  user_id: string | null;
  prompt_snippet: string;
  risk_category: string;
  reason: string;
}

export interface AdminOverview {
  usersTotal: number;
  usersActive: number;
  usersInvited: number;
  usersBlocked: number;
  webSessionsCount: number;
  runningAgentsCount: number;
  incidents24h: number;
  requests24h: number;
  botInfo: BotInfo;
}

export interface AdminCatalog {
  presets: RolePreset[];
  projects: Array<{ id: string; name: string; path: string; category: string; gitBranch: string | null }>;
  engines: AIEngine[];
  defaultChatHydrogenModels: string[];
  botInfo: BotInfo;
  settings: {
    publicUrl: string;
    defaultDailyLimit: number | null;
    defaultWeeklyLimit: number | null;
  };
}

export interface MessageTokenUsageModel {
  label?: string;
  steps: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

export interface MessageTokenUsage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreateTokens?: number;
  outputTokens: number;
  stepsCount: number;
  isOrchestrator?: boolean;
  models?: Record<string, MessageTokenUsageModel>;
}

export interface TokenAnalyticsSummary {
  totalTurns: number;
  workTurns: number;
  totalSteps: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreateTokens: number;
  outputTokens: number;
  cacheHitRate: number;
}

export interface TokenModeComparisonRow {
  modeKey: string;
  label: string;
  isOrchestrator: boolean;
  turns: number;
  totalSteps: number;
  avgSteps: number;
  inputPerTurn: number;
  cachePerTurn: number;
  outputPerTurn: number;
  inputPer10Steps: number;
  cachePer10Steps: number;
  outputPer10Steps: number;
  nonCachedPer10Steps: number;
  cacheHitRate: number;
  modelBreakdown: Array<{
    model: string;
    label: string;
    stepsPer10: number;
    inputPer10: number;
    cachePer10: number;
    outputPer10: number;
    cacheHitRate: number;
  }>;
}

export interface TokenByModelRow {
  model: string;
  label: string;
  turns: number;
  steps: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  nonCachedTokens: number;
  cacheHitRate: number;
}

export interface TokenByProjectRow {
  projectId: string;
  turns: number;
  steps: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  nonCachedTokens: number;
  cacheHitRate: number;
}

export interface TokenByDayRow {
  date: string;
  turns: number;
  steps: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

export interface TokenAnalyticsData {
  summary: TokenAnalyticsSummary;
  modeComparison: TokenModeComparisonRow[];
  byModel: TokenByModelRow[];
  byProject: TokenByProjectRow[];
  byDay: TokenByDayRow[];
}

export interface UsageStatsResponse {
  range: string;
  total: number;
  byUser: Array<{
    user_id: string;
    display_name: string | null;
    telegram_username: string | null;
    role: string | null;
    requests: number;
    last_request_at: number;
  }>;
  byModel: Array<{ engine: string; model: string; requests: number }>;
  byProject: Array<{ project_id: string; requests: number }>;
  tokens?: TokenAnalyticsData;
  syncInfo?: {
    scannedFiles: number;
    updatedFiles: number;
    importedTurns: number;
    updatedMessages: number;
    cached?: boolean;
  };
}

export interface UserProfileData {
  user: AuthUser;
  usage: UserUsageCounts;
  sessions: ActiveWebSession[];
  allowedProjectsDetail: Array<{ id: string; name: string }>;
  botInfo: BotInfo;
}

export interface Conversation {
  id: string;
  project_id: string;
  title: string;
  created_at: number;
  updated_at: number;
  status: 'idle' | 'running' | 'error';
  last_error?: string | null;
  isRunning?: boolean;
  queuedCount?: number;
  worktree_path?: string | null;
  worktree_branch?: string | null;
  engine?: string | null;
  model?: string | null;
  planner_model?: string | null;
  executor_model?: string | null;
  mode?: string | null;
  effort?: string | null;
  projectName?: string | null;
  projectBranch?: string | null;
  lastMessagePreview?: string | null;
  lastMessageRole?: 'user' | 'assistant' | null;
  lastMessageStatus?: 'done' | 'streaming' | 'stopped' | 'error' | null;
  context_tokens?: number | null;
  agy_id?: string | null;
  isPinned?: boolean;
  isArchived?: boolean;
  reviewedAt?: number | null;
  is_pinned?: number;
  is_archived?: number;
  reviewed_at?: number | null;
}

export interface GitInfo {
  isGit: boolean;
  currentBranch: string | null;
  isClean: boolean;
  worktrees: Array<{
    worktree: string;
    branch?: string;
    head?: string;
  }>;
}

export interface UploadedChatFile {
  id: string;
  name: string;
  size: number;
  type: string;
  path: string;
  isText: boolean;
  preview?: string;
}

export interface Step {
  id: string;
  stepIndex: number;
  stepType: 'tool' | 'agent_response' | 'system_message';
  toolName?: string;
  toolParams?: any;
  toolOutput?: string;
  status: 'active' | 'done';
  durationSeconds?: number;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: number;
  status: 'done' | 'streaming' | 'stopped' | 'error';
  engine?: string | null;
  model?: string | null;
  tokenUsage?: MessageTokenUsage | null;
  steps?: Step[];
}

export interface QueuedTurn {
  id: string;
  conversationId: string;
  prompt: string;
  displayPrompt: string;
  hasSecret?: boolean;
  secretLabel?: string;
  engine?: string;
  model?: string;
  plannerModel?: string | null;
  executorModel?: string | null;
  mode?: string;
  effort?: string;
  createdAt: number;
}

export interface ConversationDetail extends Conversation {
  activeAssistantMessageId?: string | null;
  queuedTurns?: QueuedTurn[];
  messages: Message[];
}

export interface SecretPayload {
  label?: string;
  value: string;
}

export interface TerminalSessionItem {
  id: string;
  engine: 'gemini' | 'claude';
  engineLabel: string;
  title: string;
  size: string;
  modifiedAt: number;
  modifiedLabel: string;
  status: string;
  hasTranscript: boolean;
  projectMatch?: boolean;
  projectFolderHint?: string;
  importedConversationId?: string | null;
  importedProjectId?: string | null;
}

export interface UsageBucket {
  name: string;
  percent: number;
  fraction: number;
  resetTime: string;
  description?: string;
}

export interface UsageGroup {
  name: string;
  description?: string;
  weekly: UsageBucket | null;
  fiveHour: UsageBucket | null;
}

export interface UsageAccountSummary {
  id: string;
  label: string;
  email?: string | null;
  isActive: boolean;
  status: string;
  fiveHourPercent: number | null;
  weeklyPercent: number | null;
}

export interface UsageData {
  groups: UsageGroup[];
  updatedAt: number;
  cached?: boolean;
  activeAccount?: {
    id: string;
    label: string;
    email?: string | null;
    status?: string;
  } | null;
  geminiAccounts?: UsageAccountSummary[];
}

export interface EngineModel {
  id: string;
  name: string;
  badge?: string;
  description?: string;
  default?: boolean;
  supportsEffort?: boolean;
  supportsMode?: boolean;
  isOrchestrator?: boolean;
  bakedEffort?: string;
}

export interface OrchestratorDefaults {
  defaultModel?: string | null;
  defaultPlanner?: string | null;
  defaultExecutor?: string | null;
  defaultPlannerId?: string | null;
  defaultExecutorId?: string | null;
}

export interface AIEngine {
  id: string;
  name: string;
  provider: string;
  isAvailable: boolean;
  unavailableReason?: string;
  orchestratorDefaults?: OrchestratorDefaults;
  models: EngineModel[];
}

export interface FileItem {
  name: string;
  path: string;
  isDirectory: boolean;
  isProjectFolder?: boolean;
}

export interface FsBrowseResponse {
  currentPath: string;
  parentPath: string | null;
  isGitRepo: boolean;
  detectedProject?: {
    name: string;
    description?: string;
    branch?: string;
    path: string;
  } | null;
  items: FileItem[];
}

export interface GitStatusResponse {
  isGitRepo: boolean;
  branch: string | null;
  isClean: boolean;
  changedFiles: Array<{ file: string; status: string }>;
  diffSummary: string;
  error?: string;
}

export interface FileContentResponse {
  path: string;
  name: string;
  size: number;
  extension: string;
  content: string;
  isBinary?: boolean;
  isImage?: boolean;
  isVideo?: boolean;
  isAudio?: boolean;
  isPdf?: boolean;
  mimeType?: string;
}

export interface VersionInfo {
  success: boolean;
  currentVersion: string;
  currentCommit: string;
  currentCommitFull: string;
  branch: string;
  commitDate: string;
  commitMessage: string;
  remoteCommit: string;
  remoteCommitFull: string;
  hasUpdate: boolean;
  commitsBehind: number;
  latestRelease?: {
    tagName: string;
    name: string;
    body: string;
    publishedAt: string;
    htmlUrl: string;
  } | null;
  checkSource: string;
  isUpdating: boolean;
  lastChecked: string;
}

export interface UpdateLogEntry {
  timestamp: string;
  step: string;
  message: string;
  status: 'in_progress' | 'done' | 'failed';
}

export interface UpdateResult {
  success: boolean;
  message: string;
  logs: UpdateLogEntry[];
  backupFolder?: string;
  error?: string;
}

export interface DevPortInfo {
  port: number;
  process: string;
  address: string;
  projectId?: string | null;
  projectName?: string | null;
  cwd?: string | null;
}

export interface SystemMetrics {
  os: {
    distro: string;
    platform: string;
    kernel: string;
    arch: string;
    hostname: string;
    uptimeSeconds: number;
    formattedUptime: string;
  };
  cpu: {
    usagePercent: number;
    model: string;
    cores: number;
    loadAvg: number[];
  };
  memory: {
    totalBytes: number;
    availableBytes: number;
    usedBytes: number;
    usagePercent: number;
    formattedUsed: string;
    formattedTotal: string;
    swapTotalBytes: number;
    swapUsedBytes: number;
    swapUsagePercent: number;
    formattedSwapUsed: string;
    formattedSwapTotal: string;
  };
  disk: {
    mount: string;
    filesystem: string;
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    usagePercent: number;
    formattedUsed: string;
    formattedTotal: string;
    formattedAvailable: string;
  };
  network: {
    rxSpeedBytes: number;
    txSpeedBytes: number;
    formattedRxSpeed: string;
    formattedTxSpeed: string;
  };
  topProcesses: Array<{
    pid: number;
    user: string;
    cpu: number;
    mem: number;
    command: string;
  }>;
  timestamp: number;
}

export interface EngineAccount {
  id: string;
  engine: 'gemini' | 'claude' | 'openai';
  label: string;
  email?: string | null;
  accountType: 'system' | 'profile' | 'api_key';
  isActive: boolean;
  status: 'authorized' | 'needs_auth' | 'error' | 'unknown';
  subscriptionTier?: string | null;
  lastError?: string | null;
  lastQuota?: UsageData | null;
  lastQuotaAt?: number | null;
  hasCredentials: boolean;
  maskedKey?: string | null;
  manualAuthCommand?: string | null;
  canDelete: boolean;
  authFlowActive: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface EngineAccountAuthSession {
  accountId: string;
  active: boolean;
  status: 'running' | 'authorized' | 'exited' | 'cancelled' | 'idle';
  authUrl?: string | null;
  output: string;
  manualCommand?: string | null;
}

export type RemoteProxyMode = 'direct' | 'upstream_proxy';
export type RemoteProxyPolicy = 'strict_ai' | 'ai_plus_dev' | 'custom' | 'all_https';

export interface RemoteServerOsInfo {
  hostname?: string;
  osPretty?: string;
  platform?: string;
  arch?: string;
  nodeVersion?: string;
  homeDir?: string;
}

export interface RemoteServer {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: 'key' | 'password' | 'dedicated_key';
  keyFingerprint: string | null;
  hasPassphrase: boolean;
  bootstrapPasswordPurged: boolean;
  hasStoredPassword: boolean;
  hasDedicatedKey: boolean;
  hasUpstreamProxyUrl: boolean;
  hostKeyFingerprint: string;
  devkitStatus: 'pending' | 'installing' | 'installed' | 'error' | 'revoked';
  devkitVersion: string | null;
  devkitHash: string | null;
  remoteAppsDir: string | null;
  proxyMode: RemoteProxyMode;
  proxyPolicy: RemoteProxyPolicy;
  proxyPolicyLabel: string;
  allowedDomains: string[];
  allowHttpPort80: boolean;
  allowPty: boolean;
  isRevoked: boolean;
  isConnected: boolean;
  reverseTunnelPort: number | null;
  activeProxyGrants: number;
  projectCount: number;
  lastSeenAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  osInfo: RemoteServerOsInfo | null;
  securityRiskLevel?: 'ok' | 'warning' | 'critical' | 'unknown';
  lastSecurityAuditAt?: number | null;
  hasKeysBaseline?: boolean;
  securityAudit?: SecurityPostureReport | null;
  createdAt: number;
  updatedAt: number;
}

export interface AuthorizedKeyEntry {
  fingerprint: string;
  type: string;
  comment: string;
  isRestricted: boolean;
  isAnxdevkit: boolean;
}

export interface SecurityPostureFinding {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
}

export interface SecurityPostureReport {
  hostname?: string;
  username?: string;
  checkedAt: number;
  riskLevel: 'ok' | 'warning' | 'critical';
  qga: {
    status: 'protected' | 'restricted' | 'inactive_unmasked' | 'vulnerable';
    summary: string;
    active: boolean;
    installed: boolean;
    enabledState: string;
    virtioPortPresent: boolean;
    allowedRpcs: string[] | null;
    blockedRpcs: string[];
  };
  authorizedKeys: {
    hash: string;
    count: number;
    entries: AuthorizedKeyEntry[];
    hasBaseline: boolean;
    baselineAcceptedAt: number | null;
    driftDetected: boolean;
    addedKeys: AuthorizedKeyEntry[];
    removedKeys: string[];
  };
  sshd: {
    port: string;
    permitRootLogin: string;
    passwordAuthentication: string;
    pubkeyAuthentication: string;
    authorizedKeysFile: string;
  };
  findings: SecurityPostureFinding[];
  hardeningCommands: {
    maskQga: string;
    purgeQga: string;
    restrictQgaAllowlist: string;
    hardenSshd: string;
  };
}

export interface AccessibleServer {
  id: string;
  name: string;
  host: string;
  devkitStatus: string;
  remoteAppsDir: string | null;
  allowPty: boolean;
  isRevoked: boolean;
}

export interface ProbeHostKeyResult {
  host: string;
  resolvedIp: string;
  port: number;
  algorithm: string;
  hostKeyFingerprint: string;
  hostPublicKey: string;
}

export interface RemoteProxyAuditEvent {
  id: number;
  serverId: string;
  conversationId: string | null;
  turnId: string | null;
  protocol: string;
  targetHost: string;
  targetPort: number;
  resolvedIp: string | null;
  action: 'allow' | 'deny';
  reason: string | null;
  bytesIn: number;
  bytesOut: number;
  createdAt: number;
}
