import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import util from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = util.promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PTY_BRIDGE_PATH = path.resolve(__dirname, 'pty_bridge.py');

class TerminalManager {
  constructor() {
    this.sessions = new Map();
  }

  /**
   * Spawns an interactive shell inside a native PTY.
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
   * Writes input keystrokes to the terminal process.
   */
  write(terminalId, data) {
    const session = this.sessions.get(terminalId);
    if (!session || !session.child || !session.child.stdin.writable) return false;
    try {
      session.child.stdin.write(data);
      return true;
    } catch (err) {
      console.error(`[TerminalManager] Write error on ${terminalId}:`, err);
      return false;
    }
  }

  /**
   * Resizes the terminal dimensions via control FIFO.
   */
  resize(terminalId, cols, rows) {
    const session = this.sessions.get(terminalId);
    if (!session || !session.fifoPath || !fs.existsSync(session.fifoPath)) return false;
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
    try {
      session.child.kill('SIGTERM');
    } catch {}
    this.cleanupSession(terminalId);
  }

  cleanupSession(terminalId) {
    const session = this.sessions.get(terminalId);
    if (!session) return;
    if (session.fifoPath && fs.existsSync(session.fifoPath)) {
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
