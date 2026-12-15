import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  KeyRound,
  Plus,
  Copy,
  Check,
  RefreshCw,
  Trash2,
  FileText,
  Code2,
  Settings2,
  ScrollText,
  Sparkles,
  Power,
  RotateCw,
  ShieldCheck,
  AlertTriangle,
  X,
  Save,
  FolderGit2,
  Clock
} from 'lucide-react';
import {
  GatewayKeyItem,
  GatewayModelOption,
  GatewayLogItem,
  fetchGatewayKeys,
  createGatewayKey,
  updateGatewayKey,
  rotateGatewayKey,
  deleteGatewayKey,
  fetchGatewayKeyDoc,
  saveGatewayKeyDoc,
  compressGatewayKeyDoc,
  fetchGatewayKeyLogs
} from '../services/api.ts';

type KeyDetailTab = 'doc' | 'connect' | 'settings' | 'logs';
type SnippetKind = 'curl' | 'fetch' | 'openai';

function formatDateTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function estimateTokensClient(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 3.6));
}

export const ApiGatewayPanel: React.FC = () => {
  const [keys, setKeys] = useState<GatewayKeyItem[]>([]);
  const [models, setModels] = useState<GatewayModelOption[]>([]);
  const [defaultModels, setDefaultModels] = useState<string[]>([]);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [localBaseUrl, setLocalBaseUrl] = useState<string>('http://127.0.0.1:3050/api/v1');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<KeyDetailTab>('doc');

  // Revealed secret key (shown once on create or rotate)
  const [revealedSecret, setRevealedSecret] = useState<{ keyName: string; rawApiKey: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createProjectId, setCreateProjectId] = useState<string>('');
  const [createAllowedModels, setCreateAllowedModels] = useState<string[]>([]);
  const [createDefaultModel, setCreateDefaultModel] = useState<string>('');
  const [createRpm, setCreateRpm] = useState<string>('30');
  const [createDailyLimit, setCreateDailyLimit] = useState<string>('500');
  const [createDoc, setCreateDoc] = useState<string>('');
  const [creating, setCreating] = useState(false);

  // Selected key doc.md editor state
  const [docContent, setDocContent] = useState<string>('');
  const [docOriginal, setDocOriginal] = useState<string>('');
  const [docLoading, setDocLoading] = useState(false);
  const [docSaving, setDocSaving] = useState(false);
  const [docCompressing, setDocCompressing] = useState(false);

  // Selected key settings form
  const [editName, setEditName] = useState('');
  const [editProjectId, setEditProjectId] = useState('');
  const [editAllowedModels, setEditAllowedModels] = useState<string[]>([]);
  const [editDefaultModel, setEditDefaultModel] = useState('');
  const [editRpm, setEditRpm] = useState('30');
  const [editDailyLimit, setEditDailyLimit] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Selected key logs
  const [logs, setLogs] = useState<GatewayLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  // Connect snippet preferences
  const [snippetKind, setSnippetKind] = useState<SnippetKind>('fetch');
  const [useLocalEndpoint, setUseLocalEndpoint] = useState(true);

  const publicBaseUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/api/v1';
    return `${window.location.origin}/api/v1`;
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const copyText = useCallback(async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // fallback ignored
    }
  }, []);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchGatewayKeys();
      setKeys(data.keys || []);
      setModels(data.models || []);
      setDefaultModels(data.defaultModels || []);
      setProjects(data.projects || []);
      if (data.localBaseUrl) setLocalBaseUrl(data.localBaseUrl);
      setSelectedKeyId((prev) => {
        if (prev && data.keys.some((k) => k.id === prev)) return prev;
        return data.keys[0]?.id || null;
      });
    } catch (err: any) {
      setError(err?.message || 'Не удалось загрузить API-ключи');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const selectedKey = useMemo(
    () => keys.find((k) => k.id === selectedKeyId) || null,
    [keys, selectedKeyId]
  );

  // Sync settings form & load doc/logs when selected key changes
  useEffect(() => {
    if (!selectedKey) return;
    setEditName(selectedKey.name);
    setEditProjectId(selectedKey.projectId || '');
    setEditAllowedModels(selectedKey.allowedModels);
    setEditDefaultModel(selectedKey.defaultModel);
    setEditRpm(String(selectedKey.rateLimitRpm));
    setEditDailyLimit(selectedKey.dailyRequestLimit ? String(selectedKey.dailyRequestLimit) : '');

    let cancelled = false;
    setDocLoading(true);
    fetchGatewayKeyDoc(selectedKey.id)
      .then((res) => {
        if (!cancelled) {
          setDocContent(res.content || '');
          setDocOriginal(res.content || '');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDocContent('');
          setDocOriginal('');
        }
      })
      .finally(() => {
        if (!cancelled) setDocLoading(false);
      });

    setLogsLoading(true);
    fetchGatewayKeyLogs(selectedKey.id, 40)
      .then((res) => {
        if (!cancelled) setLogs(res.logs || []);
      })
      .catch(() => {
        if (!cancelled) setLogs([]);
      })
      .finally(() => {
        if (!cancelled) setLogsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedKey?.id]);

  const openCreateModal = () => {
    setCreateName('');
    setCreateProjectId('');
    setCreateAllowedModels(defaultModels.length > 0 ? [...defaultModels] : models.slice(0, 2).map((m) => m.id));
    setCreateDefaultModel(defaultModels[0] || models[0]?.id || '');
    setCreateRpm('30');
    setCreateDailyLimit('500');
    setCreateDoc('');
    setShowCreateModal(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createName.trim().length < 2) {
      setError('Укажите название ключа (минимум 2 символа)');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const res = await createGatewayKey({
        name: createName.trim(),
        projectId: createProjectId || null,
        allowedModels: createAllowedModels,
        defaultModel: createDefaultModel || createAllowedModels[0] || null,
        rateLimitRpm: Number(createRpm) || 30,
        dailyRequestLimit: createDailyLimit.trim() ? Number(createDailyLimit) : null,
        docContent: createDoc.trim() ? createDoc : undefined
      });
      setShowCreateModal(false);
      setRevealedSecret({ keyName: res.key.name, rawApiKey: res.rawApiKey });
      await loadKeys();
      setSelectedKeyId(res.key.id);
      setDetailTab('doc');
      showToast('API-ключ и файл doc.md созданы');
    } catch (err: any) {
      setError(err?.message || 'Ошибка создания ключа');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveDoc = async () => {
    if (!selectedKey) return;
    setDocSaving(true);
    setError(null);
    try {
      const res = await saveGatewayKeyDoc(selectedKey.id, docContent);
      setDocOriginal(res.content);
      setKeys((prev) =>
        prev.map((k) =>
          k.id === selectedKey.id
            ? { ...k, docChars: res.chars, docEstimatedTokens: res.estimatedTokens, docUpdatedAt: res.updatedAt }
            : k
        )
      );
      showToast('Контекст doc.md сохранён');
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить doc.md');
    } finally {
      setDocSaving(false);
    }
  };

  const handleCompressDoc = async () => {
    if (!selectedKey) return;
    setDocCompressing(true);
    setError(null);
    try {
      const res = await compressGatewayKeyDoc(selectedKey.id, docContent);
      setDocContent(res.content);
      showToast(`Сжато через ${res.model} (~${res.estimatedTokens} токенов). Нажмите «Сохранить» для применения.`);
    } catch (err: any) {
      setError(err?.message || 'Не удалось сжать контекст');
    } finally {
      setDocCompressing(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKey) return;
    setSavingSettings(true);
    setError(null);
    try {
      const res = await updateGatewayKey(selectedKey.id, {
        name: editName.trim(),
        projectId: editProjectId || null,
        allowedModels: editAllowedModels,
        defaultModel: editDefaultModel,
        rateLimitRpm: Number(editRpm) || 30,
        dailyRequestLimit: editDailyLimit.trim() ? Number(editDailyLimit) : null
      });
      setKeys((prev) => prev.map((k) => (k.id === res.key.id ? res.key : k)));
      showToast('Настройки ключа обновлены');
    } catch (err: any) {
      setError(err?.message || 'Не удалось обновить настройки');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleActive = async (key: GatewayKeyItem) => {
    try {
      const res = await updateGatewayKey(key.id, { isActive: !key.isActive });
      setKeys((prev) => prev.map((k) => (k.id === res.key.id ? res.key : k)));
      showToast(res.key.isActive ? 'Ключ активирован' : 'Ключ отключён');
    } catch (err: any) {
      setError(err?.message || 'Ошибка переключения статуса');
    }
  };

  const handleRotateKey = async (key: GatewayKeyItem) => {
    if (!window.confirm(`Перевыпустить секретный ключ для «${key.name}»? Старый ключ сразу перестанет работать, но doc.md сохранится.`)) {
      return;
    }
    try {
      const res = await rotateGatewayKey(key.id);
      setKeys((prev) => prev.map((k) => (k.id === res.key.id ? res.key : k)));
      setRevealedSecret({ keyName: res.key.name, rawApiKey: res.rawApiKey });
      showToast('Секретный ключ перевыпущен');
    } catch (err: any) {
      setError(err?.message || 'Ошибка перевыпуска ключа');
    }
  };

  const handleDeleteKey = async (key: GatewayKeyItem) => {
    if (!window.confirm(`Удалить ключ «${key.name}», его логи и файл doc.md? Это действие необратимо.`)) {
      return;
    }
    try {
      await deleteGatewayKey(key.id);
      setKeys((prev) => {
        const next = prev.filter((k) => k.id !== key.id);
        if (selectedKeyId === key.id) {
          setSelectedKeyId(next[0]?.id || null);
        }
        return next;
      });
      showToast('API-ключ удалён');
    } catch (err: any) {
      setError(err?.message || 'Ошибка удаления ключа');
    }
  };

  const activeEndpointUrl = useLocalEndpoint ? localBaseUrl : publicBaseUrl;
  const snippetApiKey =
    revealedSecret && selectedKey && revealedSecret.keyName === selectedKey.name
      ? revealedSecret.rawApiKey
      : 'anx_YOUR_SECRET_KEY';
  const snippetModel = selectedKey?.defaultModel || 'gemini-4-hydrogen-low';

  const codeSnippet = useMemo(() => {
    if (snippetKind === 'curl') {
      return `curl -X POST "${activeEndpointUrl}/chat/completions" \\
  -H "Authorization: Bearer ${snippetApiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${snippetModel}",
    "messages": [
      { "role": "user", "content": "Напиши краткое приветствие для пользователя" }
    ]
  }'`;
    }
    if (snippetKind === 'openai') {
      return `import OpenAI from 'openai';

const ai = new OpenAI({
  baseURL: '${activeEndpointUrl}',
  apiKey: process.env.AGENTNEXUS_API_KEY // ${snippetApiKey}
});

const res = await ai.chat.completions.create({
  model: '${snippetModel}',
  messages: [
    { role: 'user', content: 'Сгенерируй краткое описание' }
  ]
});

console.log(res.choices[0].message.content);`;
    }
    return `const res = await fetch('${activeEndpointUrl}/chat/completions', {
  method: 'POST',
  headers: {
    'Authorization': \`Bearer \${process.env.AGENTNEXUS_API_KEY}\`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    model: '${snippetModel}',
    messages: [
      { role: 'user', content: 'Привет! Помоги с задачей' }
    ]
  })
});

const data = await res.json();
console.log(data.choices[0].message.content);`;
  }, [snippetKind, activeEndpointUrl, snippetApiKey, snippetModel]);

  const totalRequestsToday = useMemo(
    () => keys.reduce((acc, k) => acc + (k.dailyRequests || 0), 0),
    [keys]
  );

  const toggleModelInList = (list: string[], id: string, setter: (next: string[]) => void) => {
    if (list.includes(id)) {
      if (list.length <= 1) return; // keep at least one
      setter(list.filter((m) => m !== id));
    } else {
      setter([...list, id]);
    }
  };

  const docDirty = docContent !== docOriginal;

  return (
    <div className="space-y-4" data-testid="api-gateway-section">
      {/* Header & Summary */}
      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-500" />
              <span>AI Gateway — API-ключи для проектов</span>
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              OpenAI-совместимый шлюз (<code className="font-mono text-[11px]">/api/v1/chat/completions</code>). Каждый ключ изолирован в своей песочнице с файлом контекста <code className="font-mono text-[11px]">doc.md</code>.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadKeys}
              className="px-3 py-2 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700/80 transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Обновить</span>
            </button>
            <button
              type="button"
              data-testid="gateway-create-key-btn"
              onClick={openCreateModal}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Создать API-ключ</span>
            </button>
          </div>
        </div>

        {/* Summary metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/5">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Ключей всего</div>
            <div className="text-lg font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
              {keys.length}
              <span className="text-xs font-normal text-emerald-500 ml-1.5">
                ({keys.filter((k) => k.isActive).length} акт.)
              </span>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/5">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Запросов сегодня</div>
            <div className="text-lg font-bold font-mono text-zinc-900 dark:text-zinc-100 mt-0.5">
              {totalRequestsToday}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/5 col-span-2">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
              <span>Локальный / Внешний Base URL</span>
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" /> Изолированная песочница
              </span>
            </div>
            <div className="text-[11.5px] font-mono text-zinc-800 dark:text-zinc-200 mt-1 truncate">
              {localBaseUrl} · {publicBaseUrl}
            </div>
          </div>
        </div>
      </div>

      {/* Feedback banners */}
      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="p-1 hover:opacity-80 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {toast && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* One-time Raw API Key reveal banner */}
      {revealedSecret && (
        <div
          data-testid="gateway-revealed-key-banner"
          className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Сохраните секретный ключ для «{revealedSecret.keyName}» — он показывается только один раз</span>
            </div>
            <button
              type="button"
              onClick={() => setRevealedSecret(null)}
              className="p-1 text-amber-700 dark:text-amber-300 hover:opacity-75 cursor-pointer"
              aria-label="Скрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <code
              data-testid="gateway-raw-api-key"
              className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-[#0b0d14] border border-amber-500/30 font-mono text-xs text-zinc-900 dark:text-zinc-100 break-all select-all"
            >
              {revealedSecret.rawApiKey}
            </code>
            <button
              type="button"
              onClick={() => copyText(revealedSecret.rawApiKey, 'revealed')}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-amber-500 hover:bg-amber-600 text-white transition inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedId === 'revealed' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'revealed' ? 'Скопировано' : 'Копировать ключ'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content: Keys List + Selected Key Workspace */}
      {loading && keys.length === 0 ? (
        <div className="p-8 text-center text-xs text-zinc-500 dark:text-zinc-400 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10">
          Загрузка ключей AI-шлюза...
        </div>
      ) : keys.length === 0 ? (
        <div className="p-8 text-center rounded-2xl bg-white dark:bg-[#11131d] border border-dashed border-zinc-300 dark:border-white/15 space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center mx-auto">
            <KeyRound className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Пока нет API-ключей
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
              Создайте первый ключ для вашего проекта (например, AutoNote или VAG Club 21), задайте ему контекст в <code className="font-mono">doc.md</code> и обращайтесь к моделям Hydrogen по OpenAI-совместимому API.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Создать первый ключ</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left column: Keys list */}
          <div className="lg:col-span-4 space-y-2">
            {keys.map((item) => {
              const isSelected = item.id === selectedKeyId;
              const projName = item.projectId
                ? projects.find((p) => p.id === item.projectId)?.name || item.projectId
                : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`gateway-key-card-${item.id}`}
                  onClick={() => setSelectedKeyId(item.id)}
                  className={`w-full text-left p-3.5 rounded-2xl border transition cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-500/[0.06] dark:bg-indigo-500/10 border-indigo-500/40 shadow-sm'
                      : 'bg-white dark:bg-[#11131d] border-zinc-200/80 dark:border-white/10 hover:border-zinc-300 dark:hover:border-white/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {item.name}
                      </div>
                      <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        {item.keyPrefix}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                        item.isActive
                          ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                          : 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {item.isActive ? 'Активен' : 'Отключён'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 mt-2.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    {projName && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-zinc-100 dark:bg-white/5 text-zinc-700 dark:text-zinc-300">
                        <FolderGit2 className="w-3 h-3" />
                        {projName}
                      </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded-md bg-zinc-100 dark:bg-white/5 font-mono">
                      doc.md ~{item.docEstimatedTokens} tok
                    </span>
                    <span className="px-1.5 py-0.5 rounded-md bg-zinc-100 dark:bg-white/5 font-mono">
                      {item.dailyRequests}
                      {item.dailyRequestLimit ? `/${item.dailyRequestLimit}` : ''} / день
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right column: Selected key details */}
          {selectedKey && (
            <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 overflow-hidden">
              {/* Key detail header & subtabs */}
              <div className="px-4 pt-4 pb-0 border-b border-zinc-200/80 dark:border-white/10">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {selectedKey.name}
                      </h3>
                      <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                        {selectedKey.keyPrefix}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                      <span>Всего запросов: <strong className="font-mono text-zinc-700 dark:text-zinc-200">{selectedKey.totalRequests}</strong></span>
                      <span>Токены: <strong className="font-mono text-zinc-700 dark:text-zinc-200">{(selectedKey.totalPromptTokens + selectedKey.totalCompletionTokens).toLocaleString('ru-RU')}</strong></span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Посл. вызов: {formatDateTime(selectedKey.lastUsedAt)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(selectedKey)}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
                        selectedKey.isActive
                          ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{selectedKey.isActive ? 'Отключить' : 'Включить'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRotateKey(selectedKey)}
                      title="Перевыпустить секретный ключ"
                      className="p-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:text-indigo-500 transition cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteKey(selectedKey)}
                      title="Удалить ключ"
                      className="p-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:text-red-500 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar -mb-px">
                  {[
                    { id: 'doc' as KeyDetailTab, label: 'Контекст doc.md', icon: FileText },
                    { id: 'connect' as KeyDetailTab, label: 'Подключение', icon: Code2 },
                    { id: 'settings' as KeyDetailTab, label: 'Настройки', icon: Settings2 },
                    { id: 'logs' as KeyDetailTab, label: `Логи (${logs.length})`, icon: ScrollText }
                  ].map((tab) => {
                    const Icon = tab.icon;
                    const active = detailTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-testid={`gateway-subtab-${tab.id}`}
                        onClick={() => setDetailTab(tab.id)}
                        className={`px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 transition cursor-pointer ${
                          active
                            ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                            : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tab body */}
              <div className="p-4">
                {/* SUBTAB 1: doc.md */}
                {detailTab === 'doc' && (
                  <div className="space-y-3" data-testid="gateway-doc-editor-pane">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <p className="text-zinc-500 dark:text-zinc-400">
                        Содержимое <code className="font-mono text-zinc-700 dark:text-zinc-200">doc.md</code> подмешивается неизменным префиксом (Prompt Cache) в каждый запрос ключа без вызова инструментов.
                      </p>
                      <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                        {docContent.length} симв. · ~{estimateTokensClient(docContent)} ток.
                      </span>
                    </div>

                    <textarea
                      data-testid="gateway-doc-textarea"
                      value={docContent}
                      onChange={(e) => setDocContent(e.target.value)}
                      disabled={docLoading}
                      rows={13}
                      placeholder="# Контекст проекта..."
                      className="w-full p-3.5 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 font-mono text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 resize-y leading-relaxed"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleCompressDoc}
                        disabled={docCompressing || docContent.trim().length < 120}
                        className="px-3 py-2 rounded-xl text-xs font-medium bg-violet-500/10 hover:bg-violet-500/20 text-violet-600 dark:text-violet-300 border border-violet-500/20 transition inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Sparkles className={`w-3.5 h-3.5 ${docCompressing ? 'animate-spin' : ''}`} />
                        <span>{docCompressing ? 'Сжимаю...' : 'Сжать контекст (Hydrogen)'}</span>
                      </button>

                      <div className="flex items-center gap-2">
                        {docDirty && (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400">
                            Есть несохранённые изменения
                          </span>
                        )}
                        <button
                          type="button"
                          data-testid="gateway-save-doc-btn"
                          onClick={handleSaveDoc}
                          disabled={docSaving || !docDirty}
                          className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{docSaving ? 'Сохранение...' : 'Сохранить doc.md'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* SUBTAB 2: Connect Snippets */}
                {detailTab === 'connect' && (
                  <div className="space-y-3" data-testid="gateway-connect-pane">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-white/5 p-1">
                        {(['fetch', 'openai', 'curl'] as SnippetKind[]).map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            onClick={() => setSnippetKind(kind)}
                            className={`px-3 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                              snippetKind === kind
                                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
                                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                            }`}
                          >
                            {kind === 'fetch' ? 'fetch (JS/TS)' : kind === 'openai' ? 'OpenAI SDK' : 'cURL'}
                          </button>
                        ))}
                      </div>

                      <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-white/5 p-1 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setUseLocalEndpoint(true)}
                          className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                            useLocalEndpoint
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          Локальный (127.0.0.1)
                        </button>
                        <button
                          type="button"
                          onClick={() => setUseLocalEndpoint(false)}
                          className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                            !useLocalEndpoint
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          Внешний (HTTPS)
                        </button>
                      </div>
                    </div>

                    <div className="relative">
                      <pre className="p-4 rounded-xl bg-zinc-950 text-zinc-100 font-mono text-[11.5px] overflow-x-auto leading-relaxed">
                        <code>{codeSnippet}</code>
                      </pre>
                      <button
                        type="button"
                        onClick={() => copyText(codeSnippet, 'snippet')}
                        className="absolute top-2.5 right-2.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        {copiedId === 'snippet' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === 'snippet' ? 'Скопировано' : 'Копировать'}</span>
                      </button>
                    </div>

                    <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400 space-y-1">
                      <div>
                        • Доступные модели ключа: <code className="font-mono text-zinc-700 dark:text-zinc-200">{selectedKey.allowedModels.join(', ')}</code>
                      </div>
                      <div>
                        • Список моделей можно получить запросом <code className="font-mono text-zinc-700 dark:text-zinc-200">GET {activeEndpointUrl}/models</code>
                      </div>
                    </div>
                  </div>
                )}

                {/* SUBTAB 3: Settings */}
                {detailTab === 'settings' && (
                  <form onSubmit={handleSaveSettings} className="space-y-4" data-testid="gateway-settings-pane">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Название ключа</span>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          required
                          className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs text-zinc-900 dark:text-zinc-100"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Привязка к проекту (опционально)</span>
                        <select
                          value={editProjectId}
                          onChange={(e) => setEditProjectId(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs text-zinc-900 dark:text-zinc-100"
                        >
                          <option value="">Без привязки (внешний сервис)</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.id})
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="space-y-2">
                      <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Разрешённые модели</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {models.map((m) => {
                          const checked = editAllowedModels.includes(m.id);
                          return (
                            <label
                              key={m.id}
                              className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                                checked
                                  ? 'bg-indigo-500/10 border-indigo-500/35 text-zinc-900 dark:text-zinc-100'
                                  : 'bg-zinc-50 dark:bg-[#0b0d14] border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-400'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleModelInList(editAllowedModels, m.id, setEditAllowedModels)}
                                className="rounded border-zinc-300"
                              />
                              <div className="min-w-0">
                                <div className="font-medium truncate">{m.name}</div>
                                <div className="font-mono text-[10px] opacity-70 truncate">{m.id}</div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Модель по умолчанию</span>
                        <select
                          value={editDefaultModel}
                          onChange={(e) => setEditDefaultModel(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs text-zinc-900 dark:text-zinc-100"
                        >
                          {editAllowedModels.map((id) => (
                            <option key={id} value={id}>
                              {models.find((m) => m.id === id)?.name || id}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Лимит RPM (запр./мин)</span>
                        <input
                          type="number"
                          min={1}
                          max={600}
                          value={editRpm}
                          onChange={(e) => setEditRpm(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Дневной лимит (пусто = безлимит)</span>
                        <input
                          type="number"
                          min={1}
                          placeholder="Безлимит"
                          value={editDailyLimit}
                          onChange={(e) => setEditDailyLimit(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                        />
                      </label>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{savingSettings ? 'Сохранение...' : 'Сохранить настройки'}</span>
                      </button>
                    </div>
                  </form>
                )}

                {/* SUBTAB 4: Logs */}
                {detailTab === 'logs' && (
                  <div className="space-y-2.5" data-testid="gateway-logs-pane">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">
                        Последние запросы по этому ключу
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setLogsLoading(true);
                          fetchGatewayKeyLogs(selectedKey.id, 40)
                            .then((r) => setLogs(r.logs || []))
                            .finally(() => setLogsLoading(false));
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:opacity-80 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${logsLoading ? 'animate-spin' : ''}`} />
                        <span>Обновить</span>
                      </button>
                    </div>

                    {logs.length === 0 ? (
                      <div className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                        Запросов по этому ключу ещё не было.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-zinc-200/80 dark:border-white/10 text-[11px] text-zinc-500 dark:text-zinc-400">
                              <th className="py-2 pr-3 font-medium">Время</th>
                              <th className="py-2 pr-3 font-medium">Модель</th>
                              <th className="py-2 pr-3 font-medium">Статус</th>
                              <th className="py-2 pr-3 font-medium">Время отв.</th>
                              <th className="py-2 font-medium">Токены (in/out)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
                            {logs.map((log) => (
                              <tr key={log.id} className="text-[11.5px]">
                                <td className="py-2 pr-3 font-mono text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                                  {formatDateTime(log.createdAt)}
                                </td>
                                <td className="py-2 pr-3 font-mono text-zinc-800 dark:text-zinc-200">
                                  {log.model}
                                  {log.errorMessage && (
                                    <div className="text-[10.5px] text-red-500 truncate max-w-xs" title={log.errorMessage}>
                                      {log.errorMessage}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 pr-3">
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-mono text-[10.5px] ${
                                      log.statusCode >= 200 && log.statusCode < 300
                                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-red-500/12 text-red-600 dark:text-red-400'
                                    }`}
                                  >
                                    {log.statusCode}
                                  </span>
                                </td>
                                <td className="py-2 pr-3 font-mono text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
                                  {(log.durationMs / 1000).toFixed(2)}s
                                </td>
                                <td className="py-2 font-mono text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
                                  {log.promptTokens} / {log.completionTokens}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create Key Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div
            data-testid="gateway-create-modal"
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-500" />
                <span>Новый API-ключ шлюза</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Название *</span>
                  <input
                    type="text"
                    data-testid="gateway-create-name-input"
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder="Например: AutoNote API"
                    required
                    className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs text-zinc-900 dark:text-zinc-100"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Проект (опционально)</span>
                  <select
                    value={createProjectId}
                    onChange={(e) => setCreateProjectId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs text-zinc-900 dark:text-zinc-100"
                  >
                    <option value="">Без привязки</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Разрешённые модели (по умолчанию Hydrogen)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                  {models.map((m) => {
                    const checked = createAllowedModels.includes(m.id);
                    return (
                      <label
                        key={m.id}
                        className={`flex items-center gap-2 p-2 rounded-xl border text-xs cursor-pointer transition ${
                          checked
                            ? 'bg-indigo-500/10 border-indigo-500/35 text-zinc-900 dark:text-zinc-100'
                            : 'bg-zinc-50 dark:bg-[#0b0d14] border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleModelInList(createAllowedModels, m.id, setCreateAllowedModels)}
                        />
                        <span className="truncate">{m.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Лимит RPM</span>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    value={createRpm}
                    onChange={(e) => setCreateRpm(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Лимит в сутки</span>
                  <input
                    type="number"
                    min={1}
                    placeholder="Безлимит"
                    value={createDailyLimit}
                    onChange={(e) => setCreateDailyLimit(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Начальный контекст <code className="font-mono">doc.md</code> (если оставить пустым — создастся шаблон)
                </span>
                <textarea
                  value={createDoc}
                  onChange={(e) => setCreateDoc(e.target.value)}
                  rows={4}
                  placeholder="Опишите проект, стиль общения, формат ответа..."
                  className="w-full p-3 rounded-xl bg-zinc-50 dark:bg-[#0b0d14] border border-zinc-200 dark:border-white/10 font-mono text-xs text-zinc-900 dark:text-zinc-100"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  data-testid="gateway-create-submit-btn"
                  disabled={creating}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition disabled:opacity-50 cursor-pointer"
                >
                  {creating ? 'Создание...' : 'Создать ключ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
