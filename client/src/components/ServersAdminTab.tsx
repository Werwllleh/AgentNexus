import React, { useState, useEffect, useCallback } from 'react';
import {
  Server,
  Plus,
  ShieldCheck,
  ShieldAlert,
  Lock,
  KeyRound,
  RefreshCw,
  Trash2,
  PowerOff,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Network,
  Terminal,
  Eye,
  X,
  Fingerprint,
  Wifi,
  Settings2,
  ArrowRight,
  Check,
  Ban,
  Copy,
  ChevronDown,
  ChevronUp,
  Shield
} from 'lucide-react';
import {
  RemoteServer,
  ProbeHostKeyResult,
  RemoteProxyAuditEvent,
  RemoteProxyMode,
  RemoteProxyPolicy,
  SecurityPostureReport
} from '../types.ts';
import {
  fetchAdminServers,
  probeAdminServerHostKey,
  createAdminServer,
  updateAdminServer,
  installAdminServerDevkit,
  testAdminServer,
  disconnectAdminServer,
  revokeAdminServer,
  deleteAdminServer,
  fetchAdminServerProxyAudit,
  fetchLocalSecurityPosture,
  acceptLocalSecurityBaseline,
  runRemoteServerSecurityAudit,
  acceptRemoteServerKeysBaseline
} from '../services/api.ts';

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTimeShort(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  installed: {
    label: 'Anxdevkit активен',
    cls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
  },
  pending: {
    label: 'Ожидает установки',
    cls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
  },
  installing: {
    label: 'Установка...',
    cls: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25'
  },
  error: {
    label: 'Ошибка',
    cls: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25'
  },
  revoked: {
    label: 'Отозван (Kill-Switch)',
    cls: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border-zinc-500/30'
  }
};

export const ServersAdminTab: React.FC = () => {
  const [servers, setServers] = useState<RemoteServer[]>([]);
  const [vaultStatus, setVaultStatus] = useState<{ ready: boolean; keyVersion: number; keySource: string } | null>(null);
  const [hasGlobalUpstreamProxy, setHasGlobalUpstreamProxy] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add Server Modal state
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [formName, setFormName] = useState('');
  const [formHost, setFormHost] = useState('');
  const [formPort, setFormPort] = useState('22');
  const [formUser, setFormUser] = useState('');
  const [probeResult, setProbeResult] = useState<ProbeHostKeyResult | null>(null);
  const [hostKeyConfirmed, setHostKeyConfirmed] = useState(false);
  const [isProbing, setIsProbing] = useState(false);

  const [authType, setAuthType] = useState<'key' | 'password'>('key');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [password, setPassword] = useState('');
  const [purgePassword, setPurgePassword] = useState(true);

  const [proxyMode, setProxyMode] = useState<RemoteProxyMode>('direct');
  const [upstreamProxyUrl, setUpstreamProxyUrl] = useState('');
  const [proxyPolicy, setProxyPolicy] = useState<RemoteProxyPolicy>('ai_plus_dev');
  const [customDomainsText, setCustomDomainsText] = useState('');
  const [allowHttpPort80, setAllowHttpPort80] = useState(false);
  const [allowPty, setAllowPty] = useState(true);
  const [remoteAppsDir, setRemoteAppsDir] = useState('');
  const [autoInstall, setAutoInstall] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [installLogs, setInstallLogs] = useState<Array<{ ts: number; text: string }>>([]);

  // Policy edit modal
  const [editingServer, setEditingServer] = useState<RemoteServer | null>(null);
  const [editProxyMode, setEditProxyMode] = useState<RemoteProxyMode>('direct');
  const [editProxyPolicy, setEditProxyPolicy] = useState<RemoteProxyPolicy>('ai_plus_dev');
  const [editDomains, setEditDomains] = useState('');
  const [editUpstreamUrl, setEditUpstreamUrl] = useState('');
  const [editAllow80, setEditAllow80] = useState(false);
  const [editAllowPty, setEditAllowPty] = useState(true);
  const [editAppsDir, setEditAppsDir] = useState('');

  // Proxy Audit Modal
  const [auditServer, setAuditServer] = useState<RemoteServer | null>(null);
  const [auditEvents, setAuditEvents] = useState<RemoteProxyAuditEvent[]>([]);
  const [isLoadingAudit, setIsLoadingAudit] = useState(false);

  // Local & Remote QGA / SSH / authorized_keys Security Posture
  const [localPosture, setLocalPosture] = useState<SecurityPostureReport | null>(null);
  const [isLoadingLocalPosture, setIsLoadingLocalPosture] = useState(false);
  const [isLocalPostureExpanded, setIsLocalPostureExpanded] = useState(false);
  const [postureModalServer, setPostureModalServer] = useState<RemoteServer | null>(null);
  const [postureModalReport, setPostureModalReport] = useState<SecurityPostureReport | null>(null);
  const [isLoadingRemotePosture, setIsLoadingRemotePosture] = useState(false);
  const [copiedCmdKey, setCopiedCmdKey] = useState<string | null>(null);

  const copyHardeningCmd = (key: string, cmd: string) => {
    navigator.clipboard?.writeText(cmd).then(() => {
      setCopiedCmdKey(key);
      setTimeout(() => setCopiedCmdKey((prev) => (prev === key ? null : prev)), 1800);
    });
  };

  const loadLocalPosture = useCallback(async () => {
    setIsLoadingLocalPosture(true);
    try {
      const res = await fetchLocalSecurityPosture();
      setLocalPosture(res.report || null);
    } catch {
      // non-fatal
    } finally {
      setIsLoadingLocalPosture(false);
    }
  }, []);

  const handleAcceptLocalBaseline = async () => {
    setIsLoadingLocalPosture(true);
    try {
      const res = await acceptLocalSecurityBaseline();
      setLocalPosture(res.report || null);
      setBanner({
        type: 'success',
        text: `Эталон authorized_keys локального сервера зафиксирован (${res.report.authorizedKeys.count} ключей).`
      });
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Ошибка фиксации эталона ключей' });
    } finally {
      setIsLoadingLocalPosture(false);
    }
  };

  const openRemoteSecurityPosture = async (srv: RemoteServer) => {
    setPostureModalServer(srv);
    setPostureModalReport(srv.securityAudit || null);
    if (srv.devkitStatus === 'installed' && !srv.isRevoked) {
      setIsLoadingRemotePosture(true);
      try {
        const res = await runRemoteServerSecurityAudit(srv.id);
        setPostureModalReport(res.report);
        await loadServers();
      } catch (err: any) {
        setBanner({ type: 'error', text: `Ошибка аудита "${srv.name}": ${err.message}` });
      } finally {
        setIsLoadingRemotePosture(false);
      }
    }
  };

  const handleAcceptRemoteBaseline = async (srv: RemoteServer) => {
    setIsLoadingRemotePosture(true);
    try {
      const res = await acceptRemoteServerKeysBaseline(srv.id);
      setPostureModalReport(res.report);
      setBanner({
        type: 'success',
        text: `Эталон authorized_keys для "${srv.name}" обновлён (${res.report.authorizedKeys.count} ключей).`
      });
      await loadServers();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Ошибка обновления эталона' });
    } finally {
      setIsLoadingRemotePosture(false);
    }
  };

  const loadServers = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await fetchAdminServers();
      setServers(data.servers || []);
      setVaultStatus(data.vaultStatus || null);
      setHasGlobalUpstreamProxy(Boolean(data.hasGlobalUpstreamProxy));
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Не удалось загрузить список серверов' });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadServers();
    loadLocalPosture();
  }, [loadServers, loadLocalPosture]);

  const resetAddWizard = () => {
    setStep(1);
    setFormName('');
    setFormHost('');
    setFormPort('22');
    setFormUser('');
    setProbeResult(null);
    setHostKeyConfirmed(false);
    setAuthType('key');
    setPrivateKey('');
    setPassphrase('');
    setPassword('');
    setPurgePassword(true);
    setProxyMode('direct');
    setUpstreamProxyUrl('');
    setProxyPolicy('ai_plus_dev');
    setCustomDomainsText('');
    setAllowHttpPort80(false);
    setAllowPty(true);
    setRemoteAppsDir('');
    setAutoInstall(true);
    setModalError(null);
    setInstallLogs([]);
  };

  const handleOpenAdd = () => {
    resetAddWizard();
    setIsAddOpen(true);
  };

  const handleProbeHost = async () => {
    if (!formHost.trim()) {
      setModalError('Укажите IP или домен удалённого сервера');
      return;
    }
    setIsProbing(true);
    setModalError(null);
    setProbeResult(null);
    setHostKeyConfirmed(false);
    try {
      const res = await probeAdminServerHostKey(formHost.trim(), Number(formPort) || 22);
      setProbeResult(res.probe);
    } catch (err: any) {
      setModalError(err.message || 'Не удалось получить SSH-ключ хоста');
    } finally {
      setIsProbing(false);
    }
  };

  const handleCreateAndInstall = async () => {
    if (!probeResult || !hostKeyConfirmed) {
      setModalError('Необходимо проверить и подтвердить SHA-256 отпечаток SSH-ключа хоста');
      return;
    }
    setIsSubmitting(true);
    setModalError(null);
    setInstallLogs([]);
    try {
      const allowedDomains = customDomainsText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const created = await createAdminServer({
        name: formName.trim() || `${formUser.trim()}@${formHost.trim()}`,
        host: formHost.trim(),
        port: Number(formPort) || 22,
        username: formUser.trim(),
        authType,
        ...(authType === 'key' ? { privateKey: privateKey.trim(), passphrase: passphrase || undefined } : { password }),
        hostKeyFingerprint: probeResult.hostKeyFingerprint,
        hostPublicKey: probeResult.hostPublicKey,
        remoteAppsDir: remoteAppsDir.trim() || undefined,
        proxyMode,
        proxyPolicy,
        allowedDomains,
        allowHttpPort80,
        allowPty,
        upstreamProxyUrl: proxyMode === 'upstream_proxy' && upstreamProxyUrl.trim() ? upstreamProxyUrl.trim() : undefined
      });

      // Immediately clear plaintext secrets from browser React state!
      setPrivateKey('');
      setPassphrase('');
      setPassword('');

      if (autoInstall && created.server?.id) {
        try {
          const installRes = await installAdminServerDevkit(created.server.id, purgePassword);
          setInstallLogs(installRes.logs || []);
          setBanner({
            type: 'success',
            text: `Сервер "${installRes.server.name}" подключён, Anxdevkit v${installRes.server.devkitVersion} установлен и верифицирован!`
          });
          await loadServers();
          setIsAddOpen(false);
        } catch (instErr: any) {
          setModalError(`Сервер сохранён в зашифрованном хранилище, но установка Anxdevkit завершилась ошибкой: ${instErr.message}`);
          await loadServers();
        }
      } else {
        setBanner({ type: 'success', text: `Сервер "${created.server.name}" добавлен в зашифрованное хранилище.` });
        await loadServers();
        setIsAddOpen(false);
      }
    } catch (err: any) {
      setModalError(err.message || 'Ошибка сохранения сервера');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTest = async (srv: RemoteServer) => {
    setBusyId(srv.id);
    setBanner(null);
    try {
      const res = await testAdminServer(srv.id);
      setBanner({
        type: 'success',
        text: `Сервер "${srv.name}" онлайн (${res.latencyMs} мс, Anxdevkit v${res.info?.version || '?'}, SHA-256 верифицирован).`
      });
      await loadServers();
    } catch (err: any) {
      setBanner({ type: 'error', text: `Ошибка проверки "${srv.name}": ${err.message}` });
      await loadServers();
    } finally {
      setBusyId(null);
    }
  };

  const handleInstallDevkit = async (srv: RemoteServer) => {
    setBusyId(srv.id);
    setBanner(null);
    try {
      const res = await installAdminServerDevkit(srv.id, true);
      setBanner({
        type: 'success',
        text: `Anxdevkit v${res.server.devkitVersion} успешно установлен на "${srv.name}".`
      });
      await loadServers();
    } catch (err: any) {
      setBanner({ type: 'error', text: `Ошибка установки Anxdevkit на "${srv.name}": ${err.message}` });
      await loadServers();
    } finally {
      setBusyId(null);
    }
  };

  const handleRevoke = async (srv: RemoteServer) => {
    const confirmed = window.confirm(
      `Активировать Kill-Switch для сервера "${srv.name}"?\n\n` +
        '• Все активные AI-сессии, терминалы и прокси-туннели будут мгновенно оборваны.\n' +
        '• Anxdevkit и SSH-ключ панели будут удалены с удалённого сервера (если он доступен).\n' +
        '• Все зашифрованные учётные данные будут стёрты.\n' +
        '• Клиент ни при каких обстоятельствах не сможет продолжить работу.'
    );
    if (!confirmed) return;
    setBusyId(srv.id);
    setBanner(null);
    try {
      const res = await revokeAdminServer(srv.id, { uninstallRemote: true, deleteRecord: false });
      setBanner({
        type: 'info',
        text: `Kill-Switch выполнен для "${srv.name}". Секреты уничтожены${res.remoteUninstalled ? ', ~/.anx-devkit и ключ удалены с сервера' : ' (удалённый хост недоступен — доступ полностью заблокирован на стороне панели)'}.`
      });
      await loadServers();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Ошибка отзыва сервера' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (srv: RemoteServer) => {
    if (!window.confirm(`Удалить сервер "${srv.name}" и все его удалённые проекты из панели?`)) return;
    setBusyId(srv.id);
    setBanner(null);
    try {
      await deleteAdminServer(srv.id);
      setBanner({ type: 'success', text: `Сервер "${srv.name}" удалён.` });
      await loadServers();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Ошибка удаления сервера' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (srv: RemoteServer) => {
    setBusyId(srv.id);
    try {
      await disconnectAdminServer(srv.id);
      setBanner({ type: 'info', text: `SSH-туннель для "${srv.name}" закрыт.` });
      await loadServers();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setBusyId(null);
    }
  };

  const openAudit = async (srv: RemoteServer) => {
    setAuditServer(srv);
    setIsLoadingAudit(true);
    try {
      const res = await fetchAdminServerProxyAudit(srv.id, 100);
      setAuditEvents(res.events || []);
    } catch {
      setAuditEvents([]);
    } finally {
      setIsLoadingAudit(false);
    }
  };

  const openEditPolicy = (srv: RemoteServer) => {
    setEditingServer(srv);
    setEditProxyMode(srv.proxyMode);
    setEditProxyPolicy(srv.proxyPolicy);
    setEditDomains((srv.allowedDomains || []).join('\n'));
    setEditUpstreamUrl('');
    setEditAllow80(srv.allowHttpPort80);
    setEditAllowPty(srv.allowPty);
    setEditAppsDir(srv.remoteAppsDir || '');
  };

  const handleSavePolicy = async () => {
    if (!editingServer) return;
    setBusyId(editingServer.id);
    try {
      const allowedDomains = editDomains
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await updateAdminServer(editingServer.id, {
        proxyMode: editProxyMode,
        proxyPolicy: editProxyPolicy,
        allowedDomains,
        allowHttpPort80: editAllow80,
        allowPty: editAllowPty,
        remoteAppsDir: editAppsDir.trim() || undefined,
        ...(editProxyMode === 'upstream_proxy' && editUpstreamUrl.trim()
          ? { upstreamProxyUrl: editUpstreamUrl.trim() }
          : {})
      });
      setBanner({ type: 'success', text: `Политика безопасности сервера "${editingServer.name}" обновлена.` });
      setEditingServer(null);
      await loadServers();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Ошибка обновления политики' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-testid="servers-admin-tab" className="space-y-5">
      {/* Security Overview Header */}
      <div className="rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#11131d] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20 flex items-center justify-center shrink-0">
              <Server className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Удалённые серверы и Anxdevkit
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
              <Lock className="w-3 h-3" />
              AES-256-GCM Vault {vaultStatus?.ready ? `v${vaultStatus.keyVersion}` : ''}
            </span>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Zero-Secret архитектура: AI-движок (<code className="text-[11px]">agy</code>), подписки и прокси-шлюз работают строго на этом сервере.
            На удалённом сервере без <code className="text-[11px]">sudo</code> ставится тонкий Ed25519-подписанный исполнитель <code className="text-[11px]">Anxdevkit</code> — ручной запуск и продолжение работы после отзыва физически невозможны.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadServers}
            disabled={isLoading}
            className="px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/5 transition flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Обновить
          </button>
          <button
            type="button"
            data-testid="add-remote-server-btn"
            onClick={handleOpenAdd}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Подключить сервер
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
              : banner.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/25 text-rose-800 dark:text-rose-200'
              : 'bg-indigo-500/10 border-indigo-500/25 text-indigo-800 dark:text-indigo-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Local Control Plane Security Posture (QGA + authorized_keys + sshd) */}
      <div
        data-testid="local-security-posture-card"
        className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
          localPosture?.riskLevel === 'critical'
            ? 'border-rose-500/35 bg-rose-500/[0.04] dark:bg-rose-500/[0.06]'
            : localPosture?.riskLevel === 'warning'
            ? 'border-amber-500/30 bg-amber-500/[0.04] dark:bg-amber-500/[0.05]'
            : 'border-zinc-200 dark:border-white/10 bg-white dark:bg-[#11131d]'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Shield
                className={`w-4 h-4 shrink-0 ${
                  localPosture?.riskLevel === 'critical'
                    ? 'text-rose-500'
                    : localPosture?.riskLevel === 'warning'
                    ? 'text-amber-500'
                    : 'text-emerald-500'
                }`}
              />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Аудит QGA и SSH-ключей текущего сервера
              </h3>
              {localPosture && (
                <span
                  data-testid="local-qga-status-badge"
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    localPosture.qga.status === 'vulnerable'
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                      : localPosture.qga.status === 'inactive_unmasked'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                      : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                  }`}
                >
                  QGA: {localPosture.qga.status === 'vulnerable' ? 'Активен без ограничений!' : localPosture.qga.status === 'restricted' ? 'Allowlist OK' : localPosture.qga.status === 'inactive_unmasked' ? 'Не замаскирован' : 'Защищён'}
                </span>
              )}
              {localPosture && (
                <span
                  data-testid="local-ak-status-badge"
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    localPosture.authorizedKeys.addedKeys.length > 0
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                      : localPosture.authorizedKeys.hasBaseline
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                      : 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-300 border-zinc-500/20'
                  }`}
                >
                  authorized_keys: {localPosture.authorizedKeys.addedKeys.length > 0
                    ? `Дрейф +${localPosture.authorizedKeys.addedKeys.length}!`
                    : localPosture.authorizedKeys.hasBaseline
                    ? `Эталон OK (${localPosture.authorizedKeys.count})`
                    : `Без эталона (${localPosture.authorizedKeys.count})`}
                </span>
              )}
              {localPosture && (
                <span className="px-2 py-0.5 rounded-full text-[11px] bg-zinc-100 dark:bg-white/5 text-zinc-600 dark:text-zinc-300">
                  SSH pass: {localPosture.sshd.passwordAuthentication} · root: {localPosture.sshd.permitRootLogin}
                </span>
              )}
            </div>
            {localPosture && (
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                {localPosture.qga.summary}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isLoadingLocalPosture}
              onClick={loadLocalPosture}
              className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/5 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLocalPosture ? 'animate-spin' : ''}`} />
              Проверить
            </button>
            <button
              type="button"
              data-testid="accept-local-keys-baseline-btn"
              disabled={isLoadingLocalPosture}
              onClick={handleAcceptLocalBaseline}
              className="px-2.5 py-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 flex items-center gap-1 cursor-pointer"
            >
              <Fingerprint className="w-3.5 h-3.5" />
              Зафиксировать эталон ключей
            </button>
            <button
              type="button"
              data-testid="toggle-local-posture-details-btn"
              onClick={() => setIsLocalPostureExpanded((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/5 flex items-center gap-1 cursor-pointer"
            >
              {isLocalPostureExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              Детали
            </button>
          </div>
        </div>

        {isLocalPostureExpanded && localPosture && (
          <div className="pt-3 border-t border-zinc-200/80 dark:border-white/10 space-y-3">
            {localPosture.findings.length > 0 && (
              <div className="space-y-1.5">
                {localPosture.findings.map((f) => (
                  <div
                    key={f.id}
                    className={`p-2.5 rounded-xl border text-xs ${
                      f.severity === 'critical'
                        ? 'bg-rose-500/10 border-rose-500/25 text-rose-800 dark:text-rose-200'
                        : f.severity === 'warning'
                        ? 'bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-200'
                        : 'bg-zinc-50 dark:bg-white/5 border-zinc-200/80 dark:border-white/10 text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    <div className="font-semibold">{f.title}</div>
                    <div className="opacity-90 mt-0.5">{f.detail}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Ключи в ~/.ssh/authorized_keys ({localPosture.authorizedKeys.count})
              </div>
              <div className="space-y-1">
                {localPosture.authorizedKeys.entries.map((k, idx) => {
                  const isAdded = localPosture.authorizedKeys.addedKeys.some((a) => a.fingerprint === k.fingerprint);
                  return (
                    <div
                      key={`${k.fingerprint}-${idx}`}
                      className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/10 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="font-mono text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">{k.comment}</span>
                        <span className="px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-white/10 text-zinc-700 dark:text-zinc-300 text-[10px] font-mono">{k.type}</span>
                        {k.isAnxdevkit && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px]">Anxdevkit</span>
                        )}
                        {k.isRestricted && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px]">restrict</span>
                        )}
                        {isAdded && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">НОВЫЙ!</span>
                        )}
                      </div>
                      <span className="font-mono text-[10.5px] text-zinc-500 truncate">{k.fingerprint}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Команды харденинга (выполните в терминале сервера)
              </div>
              {[
                { key: 'local-mask', label: '1. Полностью остановить и замаскировать qemu-guest-agent (рекомендуется)', cmd: localPosture.hardeningCommands.maskQga },
                { key: 'local-allow', label: '2. Альтернатива: оставить QGA только со строгим белым списком --allow-rpcs (для fsfreeze бэкапов)', cmd: localPosture.hardeningCommands.restrictQgaAllowlist },
                { key: 'local-sshd', label: '3. Отключить вход по паролю SSH (оставить только ключи)', cmd: localPosture.hardeningCommands.hardenSshd }
              ].map((item) => (
                <div key={item.key} className="p-2.5 rounded-xl bg-zinc-950 text-zinc-100 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span>{item.label}</span>
                    <button
                      type="button"
                      onClick={() => copyHardeningCmd(item.key, item.cmd)}
                      className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedCmdKey === item.key ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      {copiedCmdKey === item.key ? 'Скопировано' : 'Копировать'}
                    </button>
                  </div>
                  <code className="block font-mono text-[11px] text-emerald-300 break-all">{item.cmd}</code>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Servers List */}
      {isLoading && servers.length === 0 ? (
        <div className="py-12 flex items-center justify-center text-zinc-500 text-sm gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Загрузка удалённых серверов...
        </div>
      ) : servers.length === 0 ? (
        <div
          data-testid="servers-empty-state"
          className="rounded-2xl border border-dashed border-zinc-300 dark:border-white/15 bg-white/60 dark:bg-[#11131d]/60 p-8 sm:p-10 text-center space-y-3"
        >
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 text-indigo-500 mx-auto flex items-center justify-center">
            <Server className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Удалённые серверы пока не подключены
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto leading-relaxed">
            Подключите свой или клиентский сервер по SSH-ключу или одноразовому паролю.
            После подтверждения Host Key панель установит Anxdevkit в user-space и завернёт весь сетевой трафик через контролируемый прокси этого сервера.
          </p>
          <button
            type="button"
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Добавить первый сервер
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {servers.map((srv) => {
            const badge = STATUS_BADGES[srv.devkitStatus] || STATUS_BADGES.pending;
            const isBusy = busyId === srv.id;
            return (
              <div
                key={srv.id}
                data-testid={`remote-server-card-${srv.id}`}
                className={`rounded-2xl border p-4 sm:p-5 transition ${
                  srv.isRevoked
                    ? 'border-zinc-200/80 dark:border-white/8 bg-zinc-100/60 dark:bg-zinc-900/40 opacity-80'
                    : 'border-zinc-200 dark:border-white/10 bg-white dark:bg-[#11131d]'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          srv.isRevoked
                            ? 'bg-zinc-400'
                            : srv.isConnected
                            ? 'bg-emerald-500'
                            : srv.devkitStatus === 'installed'
                            ? 'bg-sky-500'
                            : 'bg-amber-500'
                        }`}
                      />
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {srv.name}
                      </h3>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${badge.cls}`}>
                        {badge.label}
                        {srv.devkitVersion && srv.devkitStatus === 'installed' ? ` v${srv.devkitVersion}` : ''}
                      </span>
                      {srv.isConnected && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          SSH-туннель активен
                        </span>
                      )}
                      {srv.lastLatencyMs !== null && (
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {srv.lastLatencyMs} мс
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                      <span className="font-mono text-[11.5px] text-zinc-800 dark:text-zinc-200">
                        {srv.username}@{srv.host}:{srv.port}
                      </span>
                      <span className="inline-flex items-center gap-1" title="Закреплённый SSH Host Key Fingerprint">
                        <Fingerprint className="w-3.5 h-3.5 text-indigo-500" />
                        <span className="font-mono text-[11px]">{srv.hostKeyFingerprint.slice(0, 26)}…</span>
                      </span>
                      {srv.osInfo?.osPretty && (
                        <span>
                          {srv.osInfo.osPretty} ({srv.osInfo.arch}, Node {srv.osInfo.nodeVersion})
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {srv.hasDedicatedKey && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-100 dark:bg-white/5 text-[11px] text-zinc-700 dark:text-zinc-300">
                          <KeyRound className="w-3 h-3 text-emerald-500" />
                          Dedicated Ed25519 (forced-cmd)
                        </span>
                      )}
                      {srv.bootstrapPasswordPurged && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="w-3 h-3" />
                          Пароль удалён
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-500/10 text-[11px] text-indigo-700 dark:text-indigo-300">
                        <Network className="w-3 h-3" />
                        Прокси: {srv.proxyMode === 'upstream_proxy' ? 'VPN Upstream' : 'Direct A'} · {srv.proxyPolicyLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-100 dark:bg-white/5 text-[11px] text-zinc-600 dark:text-zinc-300">
                        <Terminal className="w-3 h-3" />
                        PTY: {srv.allowPty ? 'Вкл' : 'Откл'}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-100 dark:bg-white/5 text-[11px] text-zinc-600 dark:text-zinc-300">
                        Проектов: {srv.projectCount}
                      </span>
                      {srv.securityRiskLevel && srv.securityRiskLevel !== 'unknown' && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium ${
                            srv.securityRiskLevel === 'critical'
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : srv.securityRiskLevel === 'warning'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          <Shield className="w-3 h-3" />
                          {srv.securityAudit?.authorizedKeys?.addedKeys?.length
                            ? `Новые SSH-ключи (+${srv.securityAudit.authorizedKeys.addedKeys.length})!`
                            : srv.securityRiskLevel === 'critical'
                            ? 'QGA / SSH риск!'
                            : srv.securityRiskLevel === 'warning'
                            ? 'SSH предупреждение'
                            : 'QGA & Ключи OK'}
                        </span>
                      )}
                    </div>

                    {srv.lastError && (
                      <div className="mt-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span className="break-words">{srv.lastError}</span>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!srv.isRevoked && srv.devkitStatus === 'installed' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleTest(srv)}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/5 transition flex items-center gap-1.5 cursor-pointer"
                      >
                        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5 text-emerald-500" />}
                        Тест
                      </button>
                    )}

                    {!srv.isRevoked && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleInstallDevkit(srv)}
                        className="px-2.5 py-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        {srv.devkitStatus === 'installed' ? 'Обновить DevKit' : 'Установить Anxdevkit'}
                      </button>
                    )}

                    {!srv.isRevoked && (
                      <button
                        type="button"
                        onClick={() => openEditPolicy(srv)}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/5 transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                        Политика
                      </button>
                    )}

                    {!srv.isRevoked && srv.devkitStatus === 'installed' && (
                      <button
                        type="button"
                        onClick={() => openRemoteSecurityPosture(srv)}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/5 transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <Shield className="w-3.5 h-3.5 text-indigo-500" />
                        QGA / SSH
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openAudit(srv)}
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/5 transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Аудит прокси
                    </button>

                    {srv.isConnected && !srv.isRevoked && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDisconnect(srv)}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/5 transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <PowerOff className="w-3.5 h-3.5" />
                        Откл.
                      </button>
                    )}

                    {!srv.isRevoked && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRevoke(srv)}
                        className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition flex items-center gap-1.5 cursor-pointer"
                        title="Kill-Switch: немедленный разрыв, удаление Anxdevkit и уничтожение секретов"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Kill-Switch
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDelete(srv)}
                      className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/10 text-zinc-500 hover:text-rose-600 hover:border-rose-500/30 transition cursor-pointer"
                      title="Удалить сервер"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ================================================================= */}
      {/* Add Server Step-by-Step Security Wizard Modal                     */}
      {/* ================================================================= */}
      {isAddOpen && (
        <div
          data-testid="add-server-modal"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs"
        >
          <div className="bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Подключение удалённого сервера (Шаг {step}/3)
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {step === 1 && 'Хост и подтверждение SSH Host Key (защита от MITM)'}
                    {step === 2 && 'Защищённые SSH-доступы (шифруются AES-256-GCM + AAD)'}
                    {step === 3 && 'Политика прокси Сервера A и установка Anxdevkit'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {modalError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              {step === 1 && (
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                      Название сервера
                    </label>
                    <input
                      data-testid="server-name-input"
                      type="text"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="Например: Клиент Acme Production"
                      className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-sm text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                        Хост или IP-адрес
                      </label>
                      <input
                        data-testid="server-host-input"
                        type="text"
                        value={formHost}
                        onChange={(e) => {
                          setFormHost(e.target.value);
                          setProbeResult(null);
                          setHostKeyConfirmed(false);
                        }}
                        placeholder="203.0.113.10 или srv.example.com"
                        className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-sm font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                        SSH-порт
                      </label>
                      <input
                        data-testid="server-port-input"
                        type="number"
                        value={formPort}
                        onChange={(e) => {
                          setFormPort(e.target.value);
                          setProbeResult(null);
                          setHostKeyConfirmed(false);
                        }}
                        min={1}
                        max={65535}
                        className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-sm font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                      SSH-пользователь (без sudo / root)
                    </label>
                    <input
                      data-testid="server-user-input"
                      type="text"
                      value={formUser}
                      onChange={(e) => setFormUser(e.target.value)}
                      placeholder="deploy"
                      className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-sm font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      data-testid="probe-host-key-btn"
                      onClick={handleProbeHost}
                      disabled={isProbing || !formHost.trim()}
                      className="w-full py-2.5 px-4 rounded-xl border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-xs font-medium flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
                    >
                      {isProbing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Fingerprint className="w-4 h-4" />
                      )}
                      Проверить сервер и получить SSH Host Key (TOFU)
                    </button>
                  </div>

                  {probeResult && (
                    <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                        <CheckCircle2 className="w-4 h-4" />
                        Ключ хоста получен ({probeResult.algorithm} · IP {probeResult.resolvedIp})
                      </div>
                      <div className="font-mono text-[11.5px] break-all bg-black/5 dark:bg-black/30 px-2.5 py-2 rounded-lg text-zinc-800 dark:text-zinc-200">
                        {probeResult.hostKeyFingerprint}
                      </div>
                      <label className="flex items-start gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                        <input
                          data-testid="confirm-host-key-checkbox"
                          type="checkbox"
                          checked={hostKeyConfirmed}
                          onChange={(e) => setHostKeyConfirmed(e.target.checked)}
                          className="mt-0.5 rounded"
                        />
                        <span>
                          Подтверждаю этот SHA-256 отпечаток. При изменении ключа хоста панель автоматически заблокирует соединение.
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAuthType('key')}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        authType === 'key'
                          ? 'border-indigo-500 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200'
                          : 'border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5" />
                        SSH-ключ
                      </div>
                      <div className="text-[11px] opacity-80 mt-0.5">Рекомендуется</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthType('password')}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        authType === 'password'
                          ? 'border-indigo-500 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200'
                          : 'border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5" />
                        SSH-пароль
                      </div>
                      <div className="text-[11px] opacity-80 mt-0.5">Одноразовый Bootstrap</div>
                    </button>
                  </div>

                  {authType === 'key' ? (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                          Приватный SSH-ключ (PEM / OpenSSH)
                        </label>
                        <textarea
                          data-testid="server-private-key-input"
                          rows={5}
                          value={privateKey}
                          onChange={(e) => setPrivateKey(e.target.value)}
                          placeholder="Вставьте приватный SSH-ключ (OpenSSH / PEM формат)..."
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                          Passphrase (если ключ зашифрован)
                        </label>
                        <input
                          type="password"
                          value={passphrase}
                          onChange={(e) => setPassphrase(e.target.value)}
                          autoComplete="new-password"
                          placeholder="Необязательно"
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-sm text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                          SSH-пароль для первичной установки
                        </label>
                        <input
                          data-testid="server-password-input"
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          autoComplete="new-password"
                          placeholder="••••••••••••"
                          className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-sm text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                        />
                      </div>
                      <label className="flex items-start gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={purgePassword}
                          onChange={(e) => setPurgePassword(e.target.checked)}
                          className="mt-0.5 rounded"
                        />
                        <span>
                          <strong>Удалить пароль из базы после установки Anxdevkit</strong> (панель сгенерирует выделенный ограниченный Ed25519-ключ с forced-command и переключится на него).
                        </span>
                      </label>
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-zinc-50 dark:bg-white/5 border border-zinc-200/80 dark:border-white/10 text-[11.5px] text-zinc-600 dark:text-zinc-400">
                    Секреты передаются только по HTTPS, шифруются через HKDF-SHA256 + AES-256-GCM с привязкой к ID сервера (AAD), никогда не логируются и никогда не возвращаются обратно в браузер.
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                      Маршрут выхода прокси на текущем сервере (Сервер A)
                    </label>
                    <select
                      value={proxyMode}
                      onChange={(e) => setProxyMode(e.target.value as RemoteProxyMode)}
                      className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                    >
                      <option value="direct">Напрямую с IP текущего Сервера A (через контролируемый прокси-шлюз)</option>
                      <option value="upstream_proxy">Каскадно через локальный Upstream-прокси (например, ваш VPN-прокси)</option>
                    </select>
                  </div>

                  {proxyMode === 'upstream_proxy' && (
                    <div>
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                        URL локального Upstream-прокси {hasGlobalUpstreamProxy ? '(необязательно — задан глобальный REMOTE_UPSTREAM_PROXY)' : ''}
                      </label>
                      <input
                        type="text"
                        value={upstreamProxyUrl}
                        onChange={(e) => setUpstreamProxyUrl(e.target.value)}
                        placeholder="socks5://127.0.0.1:10808 или http://127.0.0.1:8080"
                        className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                      Политика доменов прокси (плюс обязательный анти-SSRF фильтр)
                    </label>
                    <select
                      value={proxyPolicy}
                      onChange={(e) => setProxyPolicy(e.target.value as RemoteProxyPolicy)}
                      className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                    >
                      <option value="ai_plus_dev">AI + Реестры пакетов (GitHub, npm, PyPI, Node, Debian/Ubuntu)</option>
                      <option value="strict_ai">Строго только AI-домены</option>
                      <option value="custom">Только свой список доменов</option>
                      <option value="all_https">Любые публичные HTTPS (с блокировкой LAN / 127.0.0.1 / metadata)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                      Дополнительные разрешённые домены (по одному на строку, поддержка *.domain.com)
                    </label>
                    <textarea
                      rows={2}
                      value={customDomainsText}
                      onChange={(e) => setCustomDomainsText(e.target.value)}
                      placeholder="api.example.com&#10;*.mycompany.ru"
                      className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                      Корневая папка проектов на удалённом сервере (опционально)
                    </label>
                    <input
                      type="text"
                      value={remoteAppsDir}
                      onChange={(e) => setRemoteAppsDir(e.target.value)}
                      placeholder="/home/deploy/apps (по умолчанию $HOME)"
                      className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div className="space-y-2 pt-1">
                    <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                      <input type="checkbox" checked={allowPty} onChange={(e) => setAllowPty(e.target.checked)} className="rounded" />
                      <span>Разрешить подписанный веб-терминал PTY (через прокси Сервера A)</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                      <input type="checkbox" checked={allowHttpPort80} onChange={(e) => setAllowHttpPort80(e.target.checked)} className="rounded" />
                      <span>Разрешить HTTP порт 80 через прокси (по умолчанию только 443 HTTPS)</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                      <input type="checkbox" checked={autoInstall} onChange={(e) => setAutoInstall(e.target.checked)} className="rounded" />
                      <span>Сразу установить и верифицировать Anxdevkit после сохранения</span>
                    </label>
                  </div>

                  {installLogs.length > 0 && (
                    <div className="p-3 rounded-xl bg-zinc-950 text-emerald-300 font-mono text-[11px] space-y-1 max-h-40 overflow-y-auto">
                      {installLogs.map((l, idx) => (
                        <div key={idx}>• {l.text}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-white/10 flex items-center justify-between gap-2 bg-zinc-50/70 dark:bg-white/[0.02]">
              <button
                type="button"
                onClick={() => (step === 1 ? setIsAddOpen(false) : setStep((s) => (s - 1) as 1 | 2))}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5 cursor-pointer"
              >
                {step === 1 ? 'Отмена' : 'Назад'}
              </button>

              {step === 1 && (
                <button
                  type="button"
                  data-testid="wizard-step1-next"
                  disabled={!formHost.trim() || !formUser.trim() || !probeResult || !hostKeyConfirmed}
                  onClick={() => {
                    setModalError(null);
                    setStep(2);
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  Далее <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              {step === 2 && (
                <button
                  type="button"
                  data-testid="wizard-step2-next"
                  disabled={authType === 'key' ? !privateKey.trim() : !password}
                  onClick={() => {
                    setModalError(null);
                    setStep(3);
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  Далее <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              {step === 3 && (
                <button
                  type="button"
                  data-testid="wizard-submit-server"
                  disabled={isSubmitting}
                  onClick={handleCreateAndInstall}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  {autoInstall ? 'Сохранить и установить Anxdevkit' : 'Сохранить сервер'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Edit Policy Modal                                                 */}
      {/* ================================================================= */}
      {editingServer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Политика прокси и безопасности: {editingServer.name}
              </h3>
              <button type="button" onClick={() => setEditingServer(null)} className="text-zinc-400 hover:text-zinc-200 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">Маршрут прокси</label>
                <select
                  value={editProxyMode}
                  onChange={(e) => setEditProxyMode(e.target.value as RemoteProxyMode)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100"
                >
                  <option value="direct">Напрямую с IP Сервера A</option>
                  <option value="upstream_proxy">Через локальный Upstream-прокси (VPN)</option>
                </select>
              </div>
              {editProxyMode === 'upstream_proxy' && (
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                    Новый Upstream-прокси URL (оставьте пустым, чтобы сохранить текущий)
                  </label>
                  <input
                    type="text"
                    value={editUpstreamUrl}
                    onChange={(e) => setEditUpstreamUrl(e.target.value)}
                    placeholder="socks5://127.0.0.1:10808"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">Политика доменов</label>
                <select
                  value={editProxyPolicy}
                  onChange={(e) => setEditProxyPolicy(e.target.value as RemoteProxyPolicy)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100"
                >
                  <option value="ai_plus_dev">AI + Реестры пакетов</option>
                  <option value="strict_ai">Только AI-домены</option>
                  <option value="custom">Свой список доменов</option>
                  <option value="all_https">Любые публичные HTTPS (с анти-SSRF)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">Дополнительные домены</label>
                <textarea
                  rows={3}
                  value={editDomains}
                  onChange={(e) => setEditDomains(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">Папка проектов</label>
                <input
                  type="text"
                  value={editAppsDir}
                  onChange={(e) => setEditAppsDir(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                <input type="checkbox" checked={editAllowPty} onChange={(e) => setEditAllowPty(e.target.checked)} className="rounded" />
                <span>Разрешить PTY-терминал</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                <input type="checkbox" checked={editAllow80} onChange={(e) => setEditAllow80(e.target.checked)} className="rounded" />
                <span>Разрешить HTTP порт 80 через прокси</span>
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingServer(null)}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-white/10 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleSavePolicy}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Proxy Audit Log Modal                                             */}
      {/* ================================================================= */}
      {auditServer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Аудит прокси-шлюза: {auditServer.name}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Все разрешённые и заблокированные (SSRF / Policy / Kill-Switch) запросы через туннель Сервера A
                </p>
              </div>
              <button type="button" onClick={() => setAuditServer(null)} className="text-zinc-400 hover:text-zinc-200 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              {isLoadingAudit ? (
                <div className="py-10 flex items-center justify-center text-xs text-zinc-500 gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Загрузка журнала...
                </div>
              ) : auditEvents.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  Записей прокси-аудита пока нет.
                </div>
              ) : (
                <div className="space-y-2">
                  {auditEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-3 rounded-xl border border-zinc-200/80 dark:border-white/8 bg-zinc-50/70 dark:bg-white/[0.02] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              ev.action === 'allow'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {ev.action}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                            {ev.protocol} {ev.targetHost}:{ev.targetPort}
                          </span>
                          {ev.resolvedIp && (
                            <span className="font-mono text-[10.5px] text-zinc-500">({ev.resolvedIp})</span>
                          )}
                        </div>
                        {ev.reason && <div className="text-[11px] text-rose-600 dark:text-rose-400">{ev.reason}</div>}
                      </div>
                      <div className="text-[11px] text-zinc-500 shrink-0 flex items-center gap-3">
                        <span>↓ {formatBytesShort(ev.bytesIn)} / ↑ {formatBytesShort(ev.bytesOut)}</span>
                        <span>{formatTimeShort(ev.createdAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Remote Server Security Posture Modal (QGA + authorized_keys)      */}
      {/* ================================================================= */}
      {postureModalServer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  Аудит безопасности QGA и SSH: {postureModalServer.name}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Проверка qemu-guest-agent, sshd_config и контроль целостности ~/.ssh/authorized_keys
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPostureModalServer(null)}
                className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {isLoadingRemotePosture ? (
                <div className="py-10 flex items-center justify-center text-xs text-zinc-500 gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Выполнение подписанного аудита через Anxdevkit...
                </div>
              ) : !postureModalReport ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  Данные аудита недоступны.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border ${
                        postureModalReport.qga.status === 'vulnerable'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                          : postureModalReport.qga.status === 'inactive_unmasked'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                          : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                      }`}
                    >
                      {postureModalReport.qga.summary}
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-xs bg-zinc-100 dark:bg-white/5 text-zinc-700 dark:text-zinc-300">
                      SSH: port {postureModalReport.sshd.port} · root={postureModalReport.sshd.permitRootLogin} · pass={postureModalReport.sshd.passwordAuthentication}
                    </span>
                  </div>

                  {postureModalReport.findings.length > 0 && (
                    <div className="space-y-1.5">
                      {postureModalReport.findings.map((f) => (
                        <div
                          key={f.id}
                          className={`p-3 rounded-xl border text-xs ${
                            f.severity === 'critical'
                              ? 'bg-rose-500/10 border-rose-500/25 text-rose-800 dark:text-rose-200'
                              : f.severity === 'warning'
                              ? 'bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-200'
                              : 'bg-zinc-50 dark:bg-white/5 border-zinc-200/80 dark:border-white/10 text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          <div className="font-semibold">{f.title}</div>
                          <div className="opacity-90 mt-0.5">{f.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        ~/.ssh/authorized_keys ({postureModalReport.authorizedKeys.count})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleAcceptRemoteBaseline(postureModalServer)}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <Fingerprint className="w-3 h-3" /> Зафиксировать эталон
                      </button>
                    </div>
                    <div className="space-y-1">
                      {postureModalReport.authorizedKeys.entries.map((k, idx) => {
                        const isAdded = postureModalReport.authorizedKeys.addedKeys.some((a) => a.fingerprint === k.fingerprint);
                        return (
                          <div
                            key={`${k.fingerprint}-${idx}`}
                            className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/10 text-xs flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">{k.comment}</span>
                              <span className="px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-white/10 text-zinc-700 dark:text-zinc-300 text-[10px] font-mono">{k.type}</span>
                              {k.isAnxdevkit && <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px]">Anxdevkit</span>}
                              {k.isRestricted && <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px]">restrict</span>}
                              {isAdded && <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">НОВЫЙ!</span>}
                            </div>
                            <span className="font-mono text-[10.5px] text-zinc-500 truncate">{k.fingerprint}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Команды харденинга для этого сервера
                    </div>
                    {[
                      { key: 'rem-mask', label: 'Замаскировать qemu-guest-agent', cmd: postureModalReport.hardeningCommands.maskQga },
                      { key: 'rem-allow', label: 'Ограничить QGA белым списком --allow-rpcs', cmd: postureModalReport.hardeningCommands.restrictQgaAllowlist },
                      { key: 'rem-sshd', label: 'Отключить вход по паролю SSH', cmd: postureModalReport.hardeningCommands.hardenSshd }
                    ].map((item) => (
                      <div key={item.key} className="p-2.5 rounded-xl bg-zinc-950 text-zinc-100 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                          <span>{item.label}</span>
                          <button
                            type="button"
                            onClick={() => copyHardeningCmd(item.key, item.cmd)}
                            className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center gap-1 cursor-pointer"
                          >
                            {copiedCmdKey === item.key ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            {copiedCmdKey === item.key ? 'Скопировано' : 'Копировать'}
                          </button>
                        </div>
                        <code className="block font-mono text-[11px] text-emerald-300 break-all">{item.cmd}</code>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
