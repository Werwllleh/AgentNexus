import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { dbRepo } from './db.js';

const AGY_BRAIN_DIR = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
const CLAUDE_PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');

function stripAnsi(str) {
  return String(str || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extractAgyUserText(rawContent) {
  if (!rawContent || typeof rawContent !== 'string') return '';
  const match = rawContent.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  // Fallback: strip ADDITIONAL_METADATA block if present
  return rawContent
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .trim();
}

function resolveAgyBin() {
  if (process.env.AGY_BIN_PATH && fs.existsSync(process.env.AGY_BIN_PATH)) {
    return process.env.AGY_BIN_PATH;
  }
  const localCandidate = path.join(os.homedir(), '.local', 'bin', 'agy');
  if (fs.existsSync(localCandidate)) {
    return localCandidate;
  }
  return 'agy';
}

function listAgySessionsViaCli() {
  return new Promise((resolve) => {
    const binPath = resolveAgyBin();
    execFile(
      binPath,
      ['conversations', 'list', '--sort', 'age', '--limit', '0'],
      { timeout: 8000, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, TERM: 'dumb' } },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        const cleaned = stripAnsi(stdout);
        const lines = cleaned.split('\n');
        const sessions = [];
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          // Match UUID at start:
          // 5e224687-afa4-4df8-97a3-9695a3661b7f  108.8 MB  2026-11-03 20:38  idle    App Update System Design
          const match = line.match(
            /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+([\d.]+\s*[KMGT]?B)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(\S+)\s*(.*)$/i
          );
          if (!match) continue;
          const [, id, size, modifiedStr, status, titleRaw] = match;
          const modifiedMs = Date.parse(modifiedStr.replace(' ', 'T')) || Date.now();
          const title = titleRaw && titleRaw !== '(untitled)' ? titleRaw.trim() : '';
          const transcriptPath = path.join(AGY_BRAIN_DIR, id, '.system_generated', 'logs', 'transcript.jsonl');
          sessions.push({
            id,
            engine: 'gemini',
            engineLabel: 'Antigravity (agy)',
            title: title || `Сессия ${id.slice(0, 8)}`,
            size: size.trim(),
            modifiedAt: modifiedMs,
            modifiedLabel: modifiedStr.trim(),
            status: status.trim(),
            hasTranscript: fs.existsSync(transcriptPath),
            projectMatch: false
          });
        }
        resolve(sessions);
      }
    );
  });
}

function encodeClaudeProjectPath(projectPath) {
  if (!projectPath) return '';
  return projectPath.replace(/\//g, '-');
}

function extractClaudeTextContent(content) {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
      .map((item) => item.text.trim())
      .filter(Boolean)
      .join('\n\n');
  }
  return '';
}

function listClaudeSessions(projectPath = null, limit = 40) {
  if (!fs.existsSync(CLAUDE_PROJECTS_DIR)) return [];
  const encodedCurrent = projectPath ? encodeClaudeProjectPath(projectPath) : '';
  const sessions = [];

  try {
    const projectDirs = fs.readdirSync(CLAUDE_PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const dir of projectDirs) {
      const fullDir = path.join(CLAUDE_PROJECTS_DIR, dir.name);
      const isMatch = Boolean(encodedCurrent && dir.name === encodedCurrent);
      let files = [];
      try {
        files = fs.readdirSync(fullDir).filter((f) => f.endsWith('.jsonl'));
      } catch {
        continue;
      }

      for (const file of files) {
        const sessionId = file.replace(/\.jsonl$/, '');
        const fullPath = path.join(fullDir, file);
        let stat;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          continue;
        }
        if (stat.size === 0) continue;

        let title = '';
        try {
          // Read first 16KB to find first user message for title
          const fd = fs.openSync(fullPath, 'r');
          const buf = Buffer.alloc(Math.min(stat.size, 16384));
          fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);
          const lines = buf.toString('utf-8').split('\n');
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const obj = JSON.parse(line);
              if (obj.type === 'queue-operation' && obj.operation === 'enqueue' && typeof obj.content === 'string') {
                title = obj.content.trim().split('\n')[0].slice(0, 70);
                break;
              }
              if (obj.type === 'user' && obj.message) {
                const txt = extractClaudeTextContent(obj.message.content);
                if (txt) {
                  title = txt.split('\n')[0].slice(0, 70);
                  break;
                }
              }
            } catch {
              // skip malformed partial line
            }
          }
        } catch {
          // ignore read error
        }

        const modifiedAt = stat.mtimeMs;
        sessions.push({
          id: sessionId,
          engine: 'claude',
          engineLabel: 'Claude Code',
          title: title || `Claude ${sessionId.slice(0, 8)}`,
          size: formatBytes(stat.size),
          modifiedAt,
          modifiedLabel: new Date(modifiedAt).toISOString().slice(0, 16).replace('T', ' '),
          status: 'idle',
          hasTranscript: true,
          projectMatch: isMatch,
          projectFolderHint: dir.name
        });
      }
    }
  } catch (err) {
    console.warn('[CliSessionImporter] Failed to scan Claude sessions:', err.message);
  }

  return sessions
    .sort((a, b) => {
      if (a.projectMatch !== b.projectMatch) return a.projectMatch ? -1 : 1;
      return b.modifiedAt - a.modifiedAt;
    })
    .slice(0, limit);
}

export async function listTerminalSessions({ projectPath = null, engine = 'all', limit = 60 } = {}) {
  const importedMap = dbRepo.getAllImportedAgyMap();
  const tasks = [];

  if (engine === 'all' || engine === 'gemini') {
    tasks.push(listAgySessionsViaCli(limit));
  }
  if (engine === 'all' || engine === 'claude') {
    tasks.push(Promise.resolve(listClaudeSessions(projectPath, limit)));
  }

  const results = await Promise.all(tasks);
  const merged = results.flat().map((s) => {
    const imported = importedMap.get(s.id);
    return {
      ...s,
      importedConversationId: imported?.id || null,
      importedProjectId: imported?.project_id || null
    };
  });

  merged.sort((a, b) => {
    if (a.projectMatch !== b.projectMatch) return a.projectMatch ? -1 : 1;
    return (b.modifiedAt || 0) - (a.modifiedAt || 0);
  });

  return merged.slice(0, limit);
}

export function parseAgyTranscript(sessionId) {
  const transcriptPath = path.join(AGY_BRAIN_DIR, sessionId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(transcriptPath)) {
    return { messages: [], detectedModel: null, title: null };
  }

  const raw = fs.readFileSync(transcriptPath, 'utf-8');
  const lines = raw.split('\n');
  const messages = [];
  let detectedModel = null;
  let firstUserTitle = null;

  for (const line of lines) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const ts = entry.created_at ? Date.parse(entry.created_at) : Date.now();

    if (entry.type === 'USER_INPUT' && entry.source === 'USER_EXPLICIT') {
      const text = extractAgyUserText(entry.content);
      if (text) {
        if (!firstUserTitle) {
          firstUserTitle = text.split('\n')[0].trim().slice(0, 60);
        }
        messages.push({
          role: 'user',
          content: text,
          createdAt: ts,
          engine: 'gemini',
          model: null
        });
      }
    } else if (entry.type === 'PLANNER_RESPONSE' && typeof entry.content === 'string' && entry.content.trim()) {
      const model = entry.model || detectedModel || null;
      if (entry.model) detectedModel = entry.model;
      const text = entry.content.trim();
      const prev = messages[messages.length - 1];
      // Merge consecutive assistant planner responses from the same turn cleanly
      if (prev && prev.role === 'assistant') {
        prev.content = `${prev.content}\n\n${text}`;
        prev.model = model || prev.model;
      } else {
        messages.push({
          role: 'assistant',
          content: text,
          createdAt: ts,
          engine: 'gemini',
          model
        });
      }
    }
  }

  return { messages, detectedModel, title: firstUserTitle };
}

function findClaudeTranscriptPath(sessionId) {
  if (!fs.existsSync(CLAUDE_PROJECTS_DIR)) return null;
  const dirs = fs.readdirSync(CLAUDE_PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const dir of dirs) {
    const candidate = path.join(CLAUDE_PROJECTS_DIR, dir.name, `${sessionId}.jsonl`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function parseClaudeTranscript(sessionId) {
  const transcriptPath = findClaudeTranscriptPath(sessionId);
  if (!transcriptPath) {
    return { messages: [], detectedModel: null, title: null };
  }

  const raw = fs.readFileSync(transcriptPath, 'utf-8');
  const lines = raw.split('\n');
  const messages = [];
  let detectedModel = null;
  let firstUserTitle = null;

  for (const line of lines) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const ts = entry.timestamp ? Date.parse(entry.timestamp) : Date.now();

    if (entry.type === 'user' && entry.message && !entry.isMeta) {
      const text = extractClaudeTextContent(entry.message.content);
      if (text) {
        if (!firstUserTitle) {
          firstUserTitle = text.split('\n')[0].trim().slice(0, 60);
        }
        messages.push({
          role: 'user',
          content: text,
          createdAt: ts,
          engine: 'claude',
          model: null
        });
      }
    } else if (entry.type === 'assistant' && entry.message) {
      const text = extractClaudeTextContent(entry.message.content);
      const model = entry.message.model || detectedModel || null;
      if (entry.message.model) detectedModel = entry.message.model;
      if (text) {
        const prev = messages[messages.length - 1];
        if (prev && prev.role === 'assistant') {
          prev.content = `${prev.content}\n\n${text}`;
          prev.model = model || prev.model;
        } else {
          messages.push({
            role: 'assistant',
            content: text,
            createdAt: ts,
            engine: 'claude',
            model
          });
        }
      }
    }
  }

  return { messages, detectedModel, title: firstUserTitle };
}

export function importTerminalSession({ projectId, sessionId, engine = 'gemini', title = null }) {
  const cleanId = String(sessionId || '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{6,128}$/.test(cleanId)) {
    throw new Error('Некорректный ID терминальной сессии');
  }

  const normalizedEngine = engine === 'claude' ? 'claude' : 'gemini';

  // If already imported into this project, return existing conversation (and sync missing messages if any)
  const existing = dbRepo.getConversationByAgyId(cleanId);
  if (existing && existing.project_id === projectId) {
    const parsed = normalizedEngine === 'claude'
      ? parseClaudeTranscript(cleanId)
      : parseAgyTranscript(cleanId);
    const currentMessages = dbRepo.getMessagesByConversation(existing.id);
    // Append only newer messages if terminal had more turns
    if (parsed.messages.length > currentMessages.length) {
      const extra = parsed.messages.slice(currentMessages.length);
      let baseTs = Date.now();
      for (const msg of extra) {
        dbRepo.createMessage(crypto.randomUUID(), existing.id, msg.role, msg.content, 'done', {
          engine: msg.engine || normalizedEngine,
          model: msg.model || null,
          createdAt: msg.createdAt || baseTs++
        });
      }
    }
    return {
      conversation: dbRepo.getConversation(existing.id),
      importedMessagesCount: Math.max(parsed.messages.length, currentMessages.length),
      alreadyExisted: true
    };
  }

  const parsed = normalizedEngine === 'claude'
    ? parseClaudeTranscript(cleanId)
    : parseAgyTranscript(cleanId);

  const finalTitle =
    (title && title.trim()) ||
    parsed.title ||
    `Терминал ${cleanId.slice(0, 8)}`;

  const convId = crypto.randomUUID();
  const conv = dbRepo.createConversation(convId, projectId, finalTitle, {
    engine: normalizedEngine,
    model: 'auto'
  });

  dbRepo.updateConversation(convId, {
    agyId: cleanId,
    engine: normalizedEngine
  });

  let fallbackTs = Date.now() - parsed.messages.length * 1000;
  for (const msg of parsed.messages) {
    dbRepo.createMessage(crypto.randomUUID(), convId, msg.role, msg.content, 'done', {
      engine: msg.engine || normalizedEngine,
      model: msg.model || null,
      createdAt: msg.createdAt || fallbackTs++
    });
  }

  return {
    conversation: dbRepo.getConversation(convId),
    importedMessagesCount: parsed.messages.length,
    alreadyExisted: false
  };
}
