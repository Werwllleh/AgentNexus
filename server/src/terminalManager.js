import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import util from 'node:util';
import { fileURLToPath } from 'node:url';
import { remoteServerManager } from './remoteServerManager.js';

const execFileAsync = util.promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PTY_BRIDGE_PATH = path.resolve(__dirname, 'pty_bridge.py');

class TerminalManager {
  constructor() {
    this.sessions = new Map();
  }

  /**
   * Spawns an interactive local shell inside a native PTY.
   */
  async createTerminal({ terminalId, cwd, cols = 80, rows = 24, onData, onExit }) {
    if (this.sessions.has(terminalId)) {
      this.closeTerminal(terminalId);
    }

    const fifoPath = `/tmp/pty_ctrl_${terminalId}.fifo`;
    try {
      if (fs.existsSync(fifoPath)) {
        fs.unlinkSync(fifoPath);
      }
      await execFileAsync('mkfifo', [fifoPath]);
    } catch (err) {
      console.warn(`[TerminalManager] Could not create FIFO ${fifoPath}:`, err.message);
    }

    const effectiveCwd = cwd && fs.existsSync(cwd) ? cwd : process.env.HOME || os.homedir();
    const child = spawn(
      'python3',
      [PTY_BRIDGE_PATH, String(cols), String(rows), effectiveCwd, fifoPath],
      {
        stdio: ['pipe', 'pipe', 'inherit'],
        detached: false
      }
    );

    const session = {
      terminalId,
      isRemote: false,
      cwd: effectiveCwd,
      child,
      fifoPath,
      createdAt: Date.now()
    };

    this.sessions.set(terminalId, session);

    child.stdout.on('data', (chunk) => {
      if (onData) {
        onData(chunk.toString('utf-8'));
      }
    });

    child.on('close', (code) => {
      this.cleanupSession(terminalId);
      if (onExit) {
        onExit(code);
      }
    });

    child.on('error', (err) => {
      console.error(`[TerminalManager] Child error for ${terminalId}:`, err);
      this.cleanupSession(terminalId);
    });

    return session;
  }

  /**
   * Opens a signed interactive PTY on a remote server via Anxdevkit forced-command (`anx-pty`).
   * All outbound traffic from that remote terminal automatically passes through Server A's proxy.
   */
  async createRemoteTerminal({ terminalId, serverId, cwd, cols = 80, rows = 24, onData, onExit }) {
    if (this.sessions.has(terminalId)) {
      this.closeTerminal(terminalId);
    }

    const { stream, revokeGrant } = await remoteServerManager.openRemotePty(serverId, {
      cwd,
      cols,
      rows
    });

    const session = {
      terminalId,
      isRemote: true,
      serverId,
      cwd,
      stream,
      revokeGrant,
      createdAt: Date.now()
    };

    this.sessions.set(terminalId, session);

    stream.on('data', (chunk) => {
      if (onData) onData(chunk.toString('utf-8'));
    });

    stream.stderr?.on('data', (chunk) => {
      if (onData) onData(chunk.toString('utf-8'));
    });

    stream.on('close', (code) => {
      this.cleanupSession(terminalId);
      if (onExit) onExit(code ?? 0);
    });

    stream.on('error', (err) => {
      console.error(`[TerminalManager] Remote PTY error for ${terminalId}:`, err.message);
      this.cleanupSession(terminalId);
      if (onExit) onExit(1);
    });

    return session;
  }

  /**
   * Writes input keystrokes to the terminal process (local or remote SSH stream).
   */
  write(terminalId, data) {
    const session = this.sessions.get(terminalId);
    if (!session) return false;
    if (session.isRemote) {
      if (!session.stream || !session.stream.writable) return false;
      try {
        session.stream.write(data);
        return true;
      } catch (err) {
        console.error(`[TerminalManager] Remote write error on ${terminalId}:`, err.message);
        return false;
      }
    }
    if (!session.child || !session.child.stdin.writable) return false;
    try {
      session.child.stdin.write(data);
      return true;
    } catch (err) {
      console.error(`[TerminalManager] Write error on ${terminalId}:`, err);
      return false;
    }
  }

  /**
   * Resizes the terminal dimensions via control FIFO (local) or SSH setWindow (remote).
   */
  resize(terminalId, cols, rows) {
    const session = this.sessions.get(terminalId);
    if (!session) return false;
    if (session.isRemote) {
      try {
        session.stream?.setWindow(Number(rows) || 24, Number(cols) || 80, 0, 0);
        return true;
      } catch {
        return false;
      }
    }
    if (!session.fifoPath || !fs.existsSync(session.fifoPath)) return false;
    fs.writeFile(session.fifoPath, `${cols},${rows}\n`, { flag: 'a' }, (err) => {
      if (err && err.code !== 'ENOENT') {
        // ignore benign write errors
      }
    });
    return true;
  }

  /**
   * Gracefully close a terminal session.
   */
  closeTerminal(terminalId) {
    const session = this.sessions.get(terminalId);
    if (!session) return;
    if (session.isRemote) {
      try { session.stream?.close(); } catch {}
      try { session.revokeGrant?.(); } catch {}
    } else {
      try { session.child?.kill('SIGTERM'); } catch {}
    }
    this.cleanupSession(terminalId);
  }

  closeTerminalsForServer(serverId) {
    const sid = String(serverId);
    for (const [tid, sess] of Array.from(this.sessions.entries())) {
      if (sess.isRemote && sess.serverId === sid) {
        this.closeTerminal(tid);
      }
    }
  }

  cleanupSession(terminalId) {
    const session = this.sessions.get(terminalId);
    if (!session) return;
    if (session.isRemote) {
      try { session.revokeGrant?.(); } catch {}
    } else if (session.fifoPath && fs.existsSync(session.fifoPath)) {
      try {
        fs.unlinkSync(session.fifoPath);
      } catch {}
    }
    this.sessions.delete(terminalId);
  }

  getActiveSessionsCount() {
    return this.sessions.size;
  }
}

export const terminalManager = new TerminalManager();
