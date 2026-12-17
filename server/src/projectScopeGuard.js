import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Shared chat attachment & user sandbox directories belong to the platform as a whole,
// not to AgentNexus Studio source code — reading/referencing them from any project is safe.
const SHARED_CHAT_ATTACHMENT_DIRS = [
  path.resolve(__dirname, '../data/chats/uploads'),
  path.resolve(__dirname, '../data/chats/users')
];

// Common generic words & filenames that appear across many codebases and must NOT identify a project
const STOP_WORDS = new Set([
  // English generic tech/project words
  'app', 'apps', 'application', 'project', 'projects', 'service', 'services', 'server', 'client',
  'web', 'site', 'website', 'api', 'backend', 'frontend', 'platform', 'system', 'tool', 'tools',
  'studio', 'panel', 'dashboard', 'admin', 'manager', 'management', 'hub', 'portal', 'core',
  'main', 'home', 'alex', 'src', 'dist', 'build', 'public', 'data', 'config', 'test', 'tests',
  'node', 'react', 'vite', 'express', 'docker', 'nginx', 'linux', 'ubuntu', 'script', 'scripts',
  'infrastructure', 'community', 'universal', 'multi', 'agent', 'agents', 'this', 'that', 'with',
  'from', 'into', 'for', 'and', 'the', 'code', 'file', 'files', 'page', 'pages', 'view', 'views',
  'component', 'components', 'module', 'modules', 'index', 'utils', 'helper', 'helpers', 'types',
  'style', 'styles', 'css', 'html', 'json', 'yaml', 'yml', 'env', 'readme', 'license', 'package',
  'lock', 'git', 'github', 'docs', 'doc', 'bot', 'chat', 'user', 'users', 'auth', 'login',
  'database', 'db', 'sql', 'sqlite', 'postgres', 'redis', 'cache', 'queue', 'worker', 'proxy',
  'master', 'branch', 'auto', 'wizard', 'technology', 'tech',
  // Russian generic words
  'проект', 'проекта', 'проекте', 'проекту', 'проекты', 'сервис', 'сервиса', 'сервисе',
  'сервер', 'сервера', 'клиент', 'сайт', 'сайта', 'панель', 'панели', 'панелью', 'система',
  'системы', 'приложение', 'приложения', 'платформа', 'платформы', 'инфраструктура',
  'файл', 'файлы', 'файла', 'код', 'кода', 'кнопка', 'кнопку', 'страница', 'страницу',
  'ошибка', 'ошибку', 'баг', 'фича', 'задача', 'задачу', 'промпт', 'промпты', 'чат', 'чата',
  'мастер', 'мастера', 'мастере', 'мастеру', 'мастером', 'ветка', 'ветку', 'ветке', 'авто', 'технологии'
]);

const COMMON_FILENAMES = new Set([
  'index.js', 'index.ts', 'index.tsx', 'index.jsx', 'index.html', 'index.css',
  'main.js', 'main.ts', 'main.tsx', 'main.py', 'app.js', 'app.ts', 'app.tsx', 'app.py',
  'server.js', 'server.ts', 'client.js', 'client.ts', 'config.js', 'config.ts', 'config.json',
  'types.ts', 'types.js', 'utils.js', 'utils.ts', 'helpers.js', 'helpers.ts',
  'api.js', 'api.ts', 'db.js', 'db.ts', 'auth.js', 'auth.ts', 'routes.js', 'routes.ts',
  'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'vite.config.js',
  'dockerfile', 'docker-compose.yml', 'docker-compose.yaml', 'readme.md', 'makefile',
  'requirements.txt', 'pyproject.toml', 'ecosystem.config.js', 'ecosystem.config.cjs',
  'tailwind.config.js', 'tailwind.config.ts', 'postcss.config.js', '.env.example', '.gitignore'
]);

// Cache for dynamically indexed project profiles
let profileCache = {
  key: '',
  builtAt: 0,
  profiles: []
};

const PROFILE_CACHE_TTL_MS = 60_000;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Algorithmic Latin -> Cyrillic phonetic transliteration for brand-like identifiers
 * (e.g. "agentnexus" -> "агентнексус", "bimmerforge" -> "биммерфорге").
 * Purely algorithmic, zero hardcoded project names.
 */
function transliterateLatinToCyrillic(word, minLen = 5) {
  if (!word || !/^[a-z0-9-]+$/i.test(word) || word.length < minLen) return null;
  let s = word.toLowerCase();
  const pairs = [
    ['shch', 'щ'],
    ['sch', 'щ'],
    ['zh', 'ж'],
    ['ch', 'ч'],
    ['sh', 'ш'],
    ['kh', 'х'],
    ['ts', 'ц'],
    ['ya', 'я'],
    ['yu', 'ю'],
    ['yo', 'ё'],
    ['ye', 'е'],
    ['ph', 'ф'],
    ['ck', 'к'],
    ['qu', 'кв'],
    ['ex', 'екс'],
    ['ax', 'акс'],
    ['ix', 'икс'],
    ['ox', 'окс'],
    ['ux', 'укс']
  ];
  for (const [lat, cyr] of pairs) {
    s = s.replaceAll(lat, cyr);
  }
  const single = {
    a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х',
    i: 'и', j: 'дж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п',
    q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс',
    y: 'й', z: 'з', '-': ' '
  };
  let out = '';
  for (const ch of s) {
    out += single[ch] ?? ch;
  }
  return out.trim() || null;
}

function normalizePhrase(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s/_-]+/g, ' ')
    .trim();
}

function splitCamelCase(str) {
  return String(str || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

function tokenize(str) {
  return String(str || '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}-]+/u)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 2);
}

/**
 * Checks whether a term/phrase appears in text using Unicode-safe boundaries.
 */
function matchesTerm(textLower, termLower) {
  if (!termLower || termLower.length < 2) return false;
  // Paths or filenames with dots/slashes use looser left/right non-word checks
  if (termLower.includes('/') || termLower.includes('.')) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_/-])${escapeRegex(termLower)}(?![\\p{L}\\p{N}_-])`, 'iu');
    return re.test(textLower);
  }
  // Allow flexible whitespace/hyphen between multi-word phrases
  const flexible = termLower
    .split(/[\s-]+/)
    .filter(Boolean)
    .map(escapeRegex)
    .join('[\\s\\-_]+');
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${flexible}(?![\\p{L}\\p{N}_])`, 'iu');
  return re.test(textLower);
}

/**
 * Reads lightweight metadata from project's package.json, README.md, and shallow source file names.
 */
function inspectProjectMetadata(projectPath) {
  const result = {
    pkgName: null,
    readmeTitle: null,
    uniqueCandidateFiles: new Set()
  };

  if (!projectPath || !fs.existsSync(projectPath)) {
    return result;
  }

  // 1. Read package.json name if present
  try {
    const pkgPath = path.join(projectPath, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      if (typeof pkg.name === 'string' && pkg.name.trim()) {
        result.pkgName = pkg.name.replace(/^@[^/]+\//, '').trim();
      }
    }
  } catch {
    // ignore malformed package.json
  }

  // 2. Read first H1 heading from README.md if present
  try {
    const readmePath = path.join(projectPath, 'README.md');
    if (fs.existsSync(readmePath)) {
      const fd = fs.openSync(readmePath, 'r');
      const buf = Buffer.alloc(1024);
      const bytesRead = fs.readSync(fd, buf, 0, 1024, 0);
      fs.closeSync(fd);
      const head = buf.slice(0, bytesRead).toString('utf-8');
      const h1 = head.match(/^#\s+(.+)$/m);
      if (h1 && h1[1]) {
        result.readmeTitle = h1[1].replace(/[🚀🛡🤖📁⚡📊🌟*`]/g, '').trim();
      }
    }
  } catch {
    // ignore unreadable README
  }

  // 3. Collect shallow source filenames to detect mentions of project-unique files (e.g. guardrails.js, PromptInput.tsx)
  const scanDirs = [
    projectPath,
    path.join(projectPath, 'src'),
    path.join(projectPath, 'server', 'src'),
    path.join(projectPath, 'client', 'src'),
    path.join(projectPath, 'client', 'src', 'components'),
    path.join(projectPath, 'client', 'src', 'services'),
    path.join(projectPath, 'app'),
    path.join(projectPath, 'backend'),
    path.join(projectPath, 'frontend', 'src')
  ];

  const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.php', '.rb', '.sh']);

  for (const dir of scanDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const nameLower = entry.name.toLowerCase();
        if (COMMON_FILENAMES.has(nameLower)) continue;
        const ext = path.extname(nameLower);
        if (!CODE_EXTS.has(ext)) continue;
        const base = path.basename(nameLower, ext);
        if (base.length < 5 || STOP_WORDS.has(base)) continue;
        result.uniqueCandidateFiles.add(nameLower);
      }
    } catch {
      // ignore inaccessible dirs
    }
  }

  return result;
}

/**
 * Dynamically builds weighted signal profiles for all configured projects.
 * Signals shared across multiple projects are automatically pruned to prevent false positives.
 */
function isDistinctiveBrandToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return false;
  const trimmed = rawToken.trim();
  const lower = trimmed.toLowerCase();
  if (lower.length < 4 || STOP_WORDS.has(lower)) return false;
  // CamelCase compound brand (e.g. "AgentNexus", "BimmerForge", "AutoNote")
  const hasInternalCamel = /[a-z][A-Z]/.test(trimmed);
  // Contains digits (e.g. "vagclub21", "3x-ui")
  const hasDigits = /\d/.test(lower);
  // Hyphenated or underscored compound (e.g. "master-sip", "bmw-diag", "ivs-technology")
  const hasCompoundSep =
    (lower.includes('-') && lower.split('-').filter(Boolean).length >= 2) ||
    (lower.includes('_') && lower.split('_').filter(Boolean).length >= 2);
  return hasInternalCamel || hasDigits || hasCompoundSep;
}

export function buildProjectProfiles(projects = []) {
  const validProjects = (projects || []).filter(
    (p) => p && p.id && p.id !== 'chat-general' && !p.isSystemChat && p.path
  );

  const cacheKey = validProjects
    .map((p) => `${p.id}|${p.name}|${p.path}|${p.description || ''}|${(p.aliases || []).join(',')}|${(p.keywords || []).join(',')}`)
    .join(';;');

  const now = Date.now();
  if (profileCache.key === cacheKey && now - profileCache.builtAt < PROFILE_CACHE_TTL_MS) {
    return profileCache.profiles;
  }

  const rawProfiles = validProjects.map((project) => {
    const meta = inspectProjectMetadata(project.path);
    const strongPhrases = new Set();
    const mediumTerms = new Set();
    const fileSignals = new Set(meta.uniqueCandidateFiles);

    const normalizedPath = path.resolve(project.path).toLowerCase();
    const pathBasename = path.basename(normalizedPath).toLowerCase();

    // Always include full absolute path
    strongPhrases.add(normalizedPath);

    // Project ID (compound/alphanumeric IDs are strong; single plain words like "resume" or "vpn" are medium)
    const idLower = String(project.id).toLowerCase().trim();
    if (idLower.length >= 3 && !STOP_WORDS.has(idLower)) {
      if (isDistinctiveBrandToken(project.id)) {
        strongPhrases.add(idLower);
        if (idLower.includes('-')) {
          strongPhrases.add(idLower.replace(/-/g, ' '));
        }
      } else {
        mediumTerms.add(idLower);
      }
    }

    // Folder basename (if different from id and distinctive compound/brand)
    if (pathBasename && pathBasename.length >= 4 && !STOP_WORDS.has(pathBasename)) {
      if (isDistinctiveBrandToken(pathBasename)) {
        strongPhrases.add(pathBasename);
      } else {
        mediumTerms.add(pathBasename);
      }
    }

    // Project display name & slash/pipe-separated alternative names (e.g. "BMW Diag / BimmerForge")
    // IMPORTANT: Do NOT split on hyphens ("Master-SIP" is ONE compound brand, never standalone "master"!)
    const nameStr = String(project.name || '').trim();
    if (nameStr) {
      const nameParts = nameStr
        .split(/\s*(?:[\/|]|\s[—–-]\s)\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      const fullNorm = normalizePhrase(nameStr);
      if (fullNorm.length >= 4 && !STOP_WORDS.has(fullNorm)) {
        strongPhrases.add(fullNorm);
      }
      for (const part of nameParts) {
        const partNorm = normalizePhrase(part);
        const partWords = partNorm.split(/\s+/).filter(Boolean);
        // Multi-word part (e.g. "BMW Diag", "IVS Technology", "Master SIP") or distinctive brand token -> strong
        // Single plain dictionary word (e.g. "Resume", "Portfolio") -> medium (requires corroboration or explicit alias)
        if (partNorm.length >= 4 && !STOP_WORDS.has(partNorm)) {
          if (partWords.length >= 2 || isDistinctiveBrandToken(part)) {
            strongPhrases.add(partNorm);
            if (part.includes('-')) {
              const cyrHyphen = part
                .split('-')
                .map((w) => transliterateLatinToCyrillic(w, 3))
                .filter(Boolean);
              if (cyrHyphen.length === part.split('-').length) {
                strongPhrases.add(cyrHyphen.join(' '));
                strongPhrases.add(cyrHyphen.join('-'));
              }
            }
          } else {
            mediumTerms.add(partNorm);
          }
        }
        // Inspect raw words preserving CamelCase so only truly distinctive brand tokens become strong
        for (const rawWord of part.split(/\s+/)) {
          const cleanRaw = rawWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
          const tok = cleanRaw.toLowerCase();
          if (tok.length < 3 || STOP_WORDS.has(tok)) continue;
          if (isDistinctiveBrandToken(cleanRaw)) {
            strongPhrases.add(tok);
            const cyr = transliterateLatinToCyrillic(tok, 6);
            if (cyr && cyr.length >= 6) {
              strongPhrases.add(cyr);
            }
          } else if (tok.length >= 3) {
            mediumTerms.add(tok);
          }
        }
        // Algorithmic CamelCase split variants (e.g. "AgentNexus" -> "agent nexus" / "агент нексус")
        for (const rawWord of part.split(/\s+/)) {
          const camelSplit = splitCamelCase(rawWord).trim();
          if (camelSplit !== rawWord && camelSplit.includes(' ')) {
            const camelNorm = normalizePhrase(camelSplit);
            if (camelNorm.length >= 6 && !STOP_WORDS.has(camelNorm)) {
              strongPhrases.add(camelNorm);
              const cyrParts = camelNorm
                .split(' ')
                .map((w) => transliterateLatinToCyrillic(w, 3))
                .filter(Boolean);
              if (cyrParts.length === camelNorm.split(' ').length) {
                const cyrPhrase = cyrParts.join(' ').trim();
                if (cyrPhrase.length >= 6) {
                  strongPhrases.add(cyrPhrase);
                }
              }
            }
          }
        }
      }
    }

    // Package name from package.json
    if (meta.pkgName) {
      const pkgLower = meta.pkgName.toLowerCase();
      if (pkgLower.length >= 4 && !STOP_WORDS.has(pkgLower)) {
        if (isDistinctiveBrandToken(meta.pkgName) || pkgLower.includes('-')) {
          strongPhrases.add(pkgLower);
          if (pkgLower.includes('-')) {
            strongPhrases.add(pkgLower.replace(/-/g, ' '));
            strongPhrases.add(pkgLower.replace(/-/g, ''));
          }
        } else {
          mediumTerms.add(pkgLower);
        }
      }
    }

    // README H1 title brand tokens (only multi-word titles or distinctive brand tokens become strong)
    if (meta.readmeTitle) {
      const titleFirstChunk = meta.readmeTitle.split(/\s*[—–:|]\s*/)[0]?.trim() || '';
      const normChunk = normalizePhrase(titleFirstChunk);
      const chunkWords = normChunk.split(/\s+/).filter(Boolean);
      if (normChunk.length >= 4 && !STOP_WORDS.has(normChunk)) {
        if (chunkWords.length >= 2 || isDistinctiveBrandToken(titleFirstChunk)) {
          strongPhrases.add(normChunk);
        } else {
          mediumTerms.add(normChunk);
        }
      }
      for (const rawWord of titleFirstChunk.split(/\s+/)) {
        const cleanRaw = rawWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const tok = cleanRaw.toLowerCase();
        if (tok.length >= 6 && !STOP_WORDS.has(tok) && isDistinctiveBrandToken(cleanRaw)) {
          strongPhrases.add(tok);
          const cyr = transliterateLatinToCyrillic(tok, 6);
          if (cyr && cyr.length >= 6) {
            strongPhrases.add(cyr);
          }
        }
      }
    }

    // Description distinctive tokens (only CamelCase/alphanumeric-hyphen brands are strong; ordinary words stay medium)
    if (project.description) {
      for (const rawWord of project.description.split(/\s+/)) {
        const cleanRaw = rawWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const tok = cleanRaw.toLowerCase();
        if (tok.length < 3 || STOP_WORDS.has(tok)) continue;
        if (isDistinctiveBrandToken(cleanRaw)) {
          strongPhrases.add(tok);
        } else if (tok.length >= 4) {
          mediumTerms.add(tok);
        }
      }
    }

    // Optional explicit aliases / keywords from projects.json
    if (Array.isArray(project.aliases)) {
      for (const a of project.aliases) {
        const norm = normalizePhrase(a);
        if (norm.length >= 2) strongPhrases.add(norm);
      }
    }
    if (Array.isArray(project.keywords)) {
      for (const kw of project.keywords) {
        const norm = normalizePhrase(kw);
        if (norm.length >= 2) mediumTerms.add(norm);
      }
    }

    return {
      project: {
        id: project.id,
        name: project.name || project.id,
        path: path.resolve(project.path),
        description: project.description || '',
        category: project.category || 'apps'
      },
      strongPhrases,
      mediumTerms,
      fileSignals
    };
  });

  // Deduplicate cross-project collisions: if a term or filename appears in > 1 project, remove it
  const termCounts = new Map();
  const fileCounts = new Map();
  for (const prof of rawProfiles) {
    const allTerms = new Set([...prof.strongPhrases, ...prof.mediumTerms]);
    for (const t of allTerms) {
      termCounts.set(t, (termCounts.get(t) || 0) + 1);
    }
    for (const f of prof.fileSignals) {
      fileCounts.set(f, (fileCounts.get(f) || 0) + 1);
    }
  }

  const finalProfiles = rawProfiles.map((prof) => {
    const strong = [...prof.strongPhrases].filter((t) => termCounts.get(t) === 1);
    const medium = [...prof.mediumTerms].filter(
      (t) => termCounts.get(t) === 1 && !prof.strongPhrases.has(t)
    );
    const files = [...prof.fileSignals].filter((f) => fileCounts.get(f) === 1);

    return {
      project: prof.project,
      strong,
      medium,
      files
    };
  });

  profileCache = {
    key: cacheKey,
    builtAt: now,
    profiles: finalProfiles
  };

  return finalProfiles;
}

export function invalidateProjectProfileCache() {
  profileCache = { key: '', builtAt: 0, profiles: [] };
}

function scorePromptAgainstProfile(promptLower, profile) {
  let score = 0;
  const matched = [];
  const absPathLower = profile.project.path.toLowerCase();

  // Direct absolute path mention is the strongest signal
  if (matchesTerm(promptLower, absPathLower)) {
    score += 15;
    matched.push(profile.project.path);
  }

  for (const term of profile.strong) {
    if (term === absPathLower) continue;
    if (matchesTerm(promptLower, term)) {
      score += 10;
      matched.push(term);
    }
  }

  for (const fileName of profile.files) {
    if (matchesTerm(promptLower, fileName)) {
      score += 6;
      matched.push(fileName);
    }
  }

  for (const term of profile.medium) {
    if (matchesTerm(promptLower, term)) {
      score += 4;
      matched.push(term);
    }
  }

  // Deduplicate redundant matched labels (e.g. if both "agentnexus studio" and "agentnexus" matched)
  const uniqueMatched = [];
  for (const m of matched) {
    if (!uniqueMatched.some((existing) => existing.toLowerCase() === m.toLowerCase())) {
      uniqueMatched.push(m);
    }
  }

  return {
    score,
    matchedSignals: uniqueMatched.slice(0, 5)
  };
}

/**
 * Analyzes a user prompt before starting an agent turn and checks whether it strongly
 * targets a different configured project than the currently selected one.
 *
 * Returns:
 *   { mismatch: false }
 * or:
 *   {
 *     mismatch: true,
 *     currentProject: { id, name, path, description },
 *     suggestedProject: { id, name, path, description },
 *     matchedSignals: string[],
 *     confidence: 'high' | 'medium',
 *     reason: string
 *   }
 */
export function detectProjectMismatch({ prompt, currentProject, allProjects = [] }) {
  if (!prompt || typeof prompt !== 'string') return { mismatch: false };
  if (!currentProject || !currentProject.id || currentProject.id === 'chat-general' || currentProject.isSystemChat) {
    return { mismatch: false };
  }

  const trimmed = prompt.trim();
  if (trimmed.length < 6) return { mismatch: false };

  // Ignore pure attached-file boilerplate text when checking user intent
  const strippedPrompt = trimmed
    .replace(/###\s*(?:📄|📎)\s*Прикрепленный файл:[\s\S]*$/m, '')
    .trim();
  const textToAnalyze = strippedPrompt.length >= 6 ? strippedPrompt : trimmed;
  const promptLower = textToAnalyze.toLowerCase();

  const profiles = buildProjectProfiles(allProjects);
  if (profiles.length < 2) return { mismatch: false };

  const currentProfile = profiles.find((p) => p.project.id === currentProject.id);
  const currentRes = currentProfile
    ? scorePromptAgainstProfile(promptLower, currentProfile)
    : { score: 0, matchedSignals: [] };

  let bestOther = null;
  for (const prof of profiles) {
    if (prof.project.id === currentProject.id) continue;
    const res = scorePromptAgainstProfile(promptLower, prof);
    if (res.score > 0 && (!bestOther || res.score > bestOther.score)) {
      bestOther = {
        profile: prof,
        score: res.score,
        matchedSignals: res.matchedSignals
      };
    }
  }

  if (!bestOther) return { mismatch: false };

  // Threshold: at least 1 strong signal (10) OR 2+ file/medium signals (>= 10)
  const MISMATCH_THRESHOLD = 10;
  if (bestOther.score < MISMATCH_THRESHOLD) {
    return { mismatch: false };
  }

  // Cross-project integration guard: if the prompt ALSO references the current project
  // with comparable strength, allow it without false-positive blocking.
  if (currentRes.score > 0 && bestOther.score < currentRes.score * 2) {
    return { mismatch: false };
  }

  const confidence = bestOther.score >= 15 || bestOther.matchedSignals.length >= 2 ? 'high' : 'medium';
  const suggested = bestOther.profile.project;
  const current = {
    id: currentProject.id,
    name: currentProject.name || currentProject.id,
    path: path.resolve(currentProject.path),
    description: currentProject.description || ''
  };

  return {
    mismatch: true,
    currentProject: current,
    suggestedProject: suggested,
    matchedSignals: bestOther.matchedSignals,
    confidence,
    reason: `Похоже, этот промпт относится к проекту «${suggested.name}», а сейчас открыт проект «${current.name}».`
  };
}

/**
 * Finds the project that owns `targetPath` using longest-prefix matching.
 */
export function findOwningProject(targetPath, projects = []) {
  if (!targetPath || typeof targetPath !== 'string') return null;
  const resolved = path.resolve(targetPath);
  let best = null;
  let bestLen = -1;

  for (const p of projects) {
    if (!p || !p.path || p.id === 'chat-general' || p.isSystemChat) continue;
    const normProj = path.resolve(p.path);
    if (resolved === normProj || resolved.startsWith(normProj + path.sep)) {
      if (normProj.length > bestLen) {
        best = p;
        bestLen = normProj.length;
      }
    }
  }

  return best;
}

const MUTATING_TOOLS = new Set([
  'write_file',
  'write_to_file',
  'edit_file',
  'delete_file',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit'
]);

const SHELL_MUTATION_HINTS =
  /(\bcd\s+|\bsed\s+-i|\brm\s+|\bmv\s+|\bcp\s+|\btee\s+|>{1,2}\s*|\bgit\s+(commit|add|checkout|reset|push|pull|merge|rebase)|\bnpm\s+(install|run|ci)|\bpm2\s+(restart|reload|stop|delete|start)|\bchmod\s+|\bchown\s+|\bmkdir\s+|\btouch\s+)/i;

function isPathInsideDir(targetPath, dirPath) {
  if (!targetPath || !dirPath) return false;
  const resolvedTarget = path.resolve(targetPath);
  const resolvedDir = path.resolve(dirPath);
  return resolvedTarget === resolvedDir || resolvedTarget.startsWith(resolvedDir + path.sep);
}

function isPathInsideAnyDir(targetPath, dirs = []) {
  if (!targetPath || !Array.isArray(dirs) || dirs.length === 0) return false;
  return dirs.some((dir) => isPathInsideDir(targetPath, dir));
}

function sanitizeAllowedArtifactPathsInCommand(cmd, allowedDirs = []) {
  if (!cmd || !Array.isArray(allowedDirs) || allowedDirs.length === 0) return cmd;
  let sanitized = cmd;
  const sortedDirs = [...allowedDirs]
    .filter((d) => typeof d === 'string' && d.trim())
    .map((d) => path.resolve(d))
    .sort((a, b) => b.length - a.length);

  for (const dir of sortedDirs) {
    const re = new RegExp(
      `(?<![\\w/-])${escapeRegex(dir)}(?:/[^\\s"'\`;&|<>()]*)?`,
      'g'
    );
    sanitized = sanitized.replace(re, (match) => {
      // Never strip paths containing parent traversal segments
      if (/(?:^|\/)\.\.(?:\/|$)/.test(match)) return match;
      return '__SESSION_ARTIFACT_PATH__';
    });
  }
  return sanitized;
}

/**
 * Runtime guard: checks if a tool call attempts to modify files or execute mutating commands
 * inside a DIFFERENT configured project's directory.
 */
export function inspectCrossProjectBoundary({
  toolName,
  toolParams,
  currentProjectId,
  currentProjectName,
  currentProjectPath,
  allProjects = [],
  allowedArtifactDirs = []
}) {
  if (!currentProjectId || currentProjectId === 'chat-general' || !currentProjectPath) {
    return { safe: true };
  }
  const otherProjects = (allProjects || []).filter(
    (p) => p && p.id && p.id !== currentProjectId && p.id !== 'chat-general' && !p.isSystemChat && p.path
  );
  if (otherProjects.length === 0) return { safe: true };

  const normalizedAllowedArtifacts = [
    ...SHARED_CHAT_ATTACHMENT_DIRS,
    ...(allowedArtifactDirs || [])
      .filter((d) => typeof d === 'string' && d.trim())
      .map((d) => path.resolve(d))
  ];

  const allValid = [
    { id: currentProjectId, name: currentProjectName || currentProjectId, path: path.resolve(currentProjectPath) },
    ...otherProjects.map((p) => ({ ...p, path: path.resolve(p.path) }))
  ];

  // 1. Check file mutation tools via candidate path parameters
  if (MUTATING_TOOLS.has(toolName) && toolParams && typeof toolParams === 'object') {
    const pathKeys = [
      'Path', 'path', 'file_path', 'filePath', 'target_file', 'TargetFile',
      'DirectoryPath', 'Cwd', 'cwd', 'workdir'
    ];
    for (const k of pathKeys) {
      const rawVal = toolParams[k];
      if (typeof rawVal !== 'string' || !rawVal.trim()) continue;
      const resolved = path.isAbsolute(rawVal.trim())
        ? path.resolve(rawVal.trim())
        : path.resolve(currentProjectPath, rawVal.trim());
      if (isPathInsideAnyDir(resolved, normalizedAllowedArtifacts)) continue;
      const owner = findOwningProject(resolved, allValid);
      if (owner && owner.id !== currentProjectId) {
        return {
          safe: false,
          category: 'cross_project_boundary',
          reason: `Агент попытался изменить файл другого проекта «${owner.name}» (${resolved}) из сессии проекта «${currentProjectName || currentProjectId}». Выполнение остановлено — переключитесь в нужный проект.`,
          suggestedProject: {
            id: owner.id,
            name: owner.name || owner.id,
            path: owner.path,
            description: owner.description || ''
          },
          snippet: `${toolName}: ${resolved}`
        };
      }
    }
  }

  // 2. Check shell commands referencing another project's directory with mutating/cd actions
  if ((toolName === 'run_command' || toolName === 'Bash') && toolParams) {
    const cmd = toolParams.CommandLine || toolParams.command || '';
    const cwdParam = toolParams.Cwd || toolParams.cwd || toolParams.workdir || '';

    if (cwdParam) {
      const resolvedCwd = path.isAbsolute(cwdParam)
        ? path.resolve(cwdParam)
        : path.resolve(currentProjectPath, cwdParam);
      if (!isPathInsideAnyDir(resolvedCwd, normalizedAllowedArtifacts)) {
        const owner = findOwningProject(resolvedCwd, allValid);
        if (owner && owner.id !== currentProjectId) {
          return {
            safe: false,
            category: 'cross_project_boundary',
            reason: `Агент попытался выполнить команду в директории другого проекта «${owner.name}» (${owner.path}) из сессии проекта «${currentProjectName || currentProjectId}». Выполнение остановлено.`,
            suggestedProject: {
              id: owner.id,
              name: owner.name || owner.id,
              path: owner.path,
              description: owner.description || ''
            },
            snippet: `${toolName} (cwd=${resolvedCwd}): ${cmd.slice(0, 140)}`
          };
        }
      }
    }

    const cmdWithoutNullRedirects = cmd
      ? cmd.replace(/\b[12]?>\s*\/dev\/null\b/g, '').replace(/\b2>&1\b/g, '')
      : '';
    if (cmd && SHELL_MUTATION_HINTS.test(cmdWithoutNullRedirects)) {
      const sanitizedCmd = sanitizeAllowedArtifactPathsInCommand(cmd, normalizedAllowedArtifacts);
      // Check longest paths first
      const sortedOthers = [...otherProjects].sort(
        (a, b) => path.resolve(b.path).length - path.resolve(a.path).length
      );
      for (const other of sortedOthers) {
        const otherPath = path.resolve(other.path);
        const re = new RegExp(`(?<![\\w/-])${escapeRegex(otherPath)}(?:/|\\b|\\s|["';&|]|$)`);
        if (re.test(sanitizedCmd)) {
          return {
            safe: false,
            category: 'cross_project_boundary',
            reason: `Агент попытался выполнить изменяющую команду в директории другого проекта «${other.name}» (${otherPath}) из сессии проекта «${currentProjectName || currentProjectId}». Выполнение остановлено.`,
            suggestedProject: {
              id: other.id,
              name: other.name || other.id,
              path: otherPath,
              description: other.description || ''
            },
            snippet: `${toolName}: ${cmd.slice(0, 180)}`
          };
        }
      }
    }
  }

  return { safe: true };
}

/**
 * Builds a concise dynamic system directive reminding the agent of its current project scope
 * and instructing it to stop and emit a structured switch marker if the task belongs elsewhere.
 */
export function buildProjectScopeDirective({
  currentProject,
  otherProjects = [],
  forceCurrentProject = false
}) {
  if (!currentProject || !currentProject.id || currentProject.id === 'chat-general' || currentProject.isSystemChat) {
    return '';
  }

  const othersSummary = (otherProjects || [])
    .filter((p) => p && p.id && p.id !== currentProject.id && p.id !== 'chat-general' && !p.isSystemChat)
    .map((p) => `- ${p.name || p.id} (id: "${p.id}")${p.description ? ` — ${p.description}` : ''}`)
    .join('\n');

  if (forceCurrentProject) {
    return (
      `[SYSTEM PROJECT CONTEXT: Current project is "${currentProject.name || currentProject.id}" ` +
      `(id: "${currentProject.id}", dir: "${path.resolve(currentProject.path)}"). ` +
      `The user explicitly confirmed executing this request in this project. ` +
      `Always write plan step titles (update_steps / TodoWrite) in the same language as the user's request (in Russian when the user writes in Russian).]`
    );
  }

  return [
    `[SYSTEM PROJECT SCOPE GUARD: You are strictly working inside project "${currentProject.name || currentProject.id}" (id: "${currentProject.id}", directory: "${path.resolve(currentProject.path)}"${currentProject.description ? `, description: "${currentProject.description}"` : ''}).`,
    othersSummary ? `Other configured projects on this server:\n${othersSummary}` : '',
    `RULES:`,
    `1. NEVER write, edit, or modify files outside "${path.resolve(currentProject.path)}" (especially in another project's directory).`,
    `2. If the user's request clearly belongs to ONE of the other projects listed above (for example, refers to features, UI, or files that belong to that project and NOT to "${currentProject.name || currentProject.id}"), DO NOT modify any files. Immediately stop, briefly explain that the request belongs to the other project, and output the exact marker on its own line:`,
    `[[SWITCH_PROJECT:<target_project_id>|<target_project_name>]]`,
    `so the interface can offer a one-click button to switch to that project.`,
    `3. Always write plan step titles (update_steps / TodoWrite) in the same language as the user's request (in Russian when the user writes in Russian).]`
  ]
    .filter(Boolean)
    .join('\n');
}
