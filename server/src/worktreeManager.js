import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import util from 'node:util';

const execFileAsync = util.promisify(execFile);

export const worktreeManager = {
  /**
   * Check if given directory is inside a valid git repository.
   */
  async isGitRepo(projectPath) {
    if (!projectPath || !fs.existsSync(projectPath)) return false;
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: projectPath,
        timeout: 5000
      });
      return stdout.trim() === 'true';
    } catch {
      return false;
    }
  },

  /**
   * Get basic Git status and current branch information for project.
   */
  async getGitInfo(projectPath) {
    const isGit = await this.isGitRepo(projectPath);
    if (!isGit) {
      return { isGit: false, currentBranch: null, isClean: true, worktrees: [] };
    }

    try {
      const [branchRes, statusRes, worktreesRes] = await Promise.all([
        execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: projectPath, timeout: 5000 }),
        execFileAsync('git', ['status', '--porcelain'], { cwd: projectPath, timeout: 5000 }),
        this.listWorktrees(projectPath)
      ]);

      const currentBranch = branchRes.stdout.trim() || 'master';
      const isClean = statusRes.stdout.trim().length === 0;

      return {
        isGit: true,
        currentBranch,
        isClean,
        worktrees: worktreesRes
      };
    } catch (err) {
      console.warn(`[WorktreeManager] Error fetching git info for ${projectPath}:`, err.message);
      return { isGit: true, currentBranch: 'master', isClean: true, worktrees: [] };
    }
  },

  /**
   * List all active git worktrees for the project.
   */
  async listWorktrees(projectPath) {
    try {
      const { stdout } = await execFileAsync('git', ['worktree', 'list', '--porcelain'], {
        cwd: projectPath,
        timeout: 5000
      });

      const lines = stdout.split('\n');
      const worktrees = [];
      let current = {};

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
          if (current.worktree) {
            worktrees.push(current);
            current = {};
          }
          continue;
        }

        if (line.startsWith('worktree ')) {
          current.worktree = line.substring(9).trim();
        } else if (line.startsWith('branch ')) {
          const branchRef = line.substring(7).trim();
          current.branch = branchRef.replace(/^refs\/heads\//, '');
        } else if (line.startsWith('HEAD ')) {
          current.head = line.substring(5).trim();
        } else if (line === 'bare') {
          current.bare = true;
        } else if (line === 'detached') {
          current.detached = true;
        }
      }

      if (current.worktree) {
        worktrees.push(current);
      }

      return worktrees;
    } catch (err) {
      console.warn(`[WorktreeManager] Error listing worktrees in ${projectPath}:`, err.message);
      return [];
    }
  },

  /**
   * Ensure .worktrees entry exists in .gitignore
   */
  ensureGitignore(projectPath) {
    try {
      const gitignorePath = path.join(projectPath, '.gitignore');
      if (fs.existsSync(gitignorePath)) {
        const content = fs.readFileSync(gitignorePath, 'utf8');
        if (!content.includes('.worktrees')) {
          fs.appendFileSync(gitignorePath, '\n# Git worktrees managed by AgentNexus\n.worktrees/\n');
        }
      } else {
        fs.writeFileSync(gitignorePath, '# Git worktrees managed by AgentNexus\n.worktrees/\n');
      }
    } catch (err) {
      console.warn(`[WorktreeManager] Could not update .gitignore in ${projectPath}:`, err.message);
    }
  },

  /**
   * Create a new isolated Git worktree for an agent conversation.
   */
  async createWorktree(projectPath, rawBranchName) {
    const isGit = await this.isGitRepo(projectPath);
    if (!isGit) {
      throw new Error('Данный проект не является Git-репозиторием');
    }

    const sanitizedBranch = (rawBranchName || `task-${Date.now().toString(36)}`)
      .trim()
      .replace(/[^a-zA-Z0-9_\-\/]/g, '-')
      .replace(/\/+/g, '/')
      .replace(/^[-/]+|[-/]+$/g, '');

    if (!sanitizedBranch) {
      throw new Error('Некорректное имя ветки');
    }

    const safeFolder = sanitizedBranch.replace(/\//g, '_');
    const worktreeDir = path.join(projectPath, '.worktrees', safeFolder);

    // Make sure .worktrees directory exists and is gitignored
    this.ensureGitignore(projectPath);
    const parentDir = path.join(projectPath, '.worktrees');
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }

    // Check if worktree directory already exists
    if (fs.existsSync(worktreeDir)) {
      // Check if git recognizes it as worktree
      const existing = await this.listWorktrees(projectPath);
      const found = existing.find((w) => path.resolve(w.worktree) === path.resolve(worktreeDir));
      if (found) {
        return {
          worktreePath: worktreeDir,
          branchName: found.branch || sanitizedBranch
        };
      }
      // If it exists but is not registered, delete stale folder
      fs.rmSync(worktreeDir, { recursive: true, force: true });
    }

    // Check if branch already exists in git
    let branchExists = false;
    try {
      await execFileAsync('git', ['rev-parse', '--verify', `refs/heads/${sanitizedBranch}`], {
        cwd: projectPath,
        timeout: 5000
      });
      branchExists = true;
    } catch {
      branchExists = false;
    }

    const args = branchExists
      ? ['worktree', 'add', worktreeDir, sanitizedBranch]
      : ['worktree', 'add', '-b', sanitizedBranch, worktreeDir, 'HEAD'];

    try {
      await execFileAsync('git', args, { cwd: projectPath, timeout: 10000 });
    } catch (err) {
      throw new Error(`Ошибка создания git worktree: ${err.message}`);
    }

    return {
      worktreePath: worktreeDir,
      branchName: sanitizedBranch
    };
  },

  /**
   * Merge worktree branch into project's primary branch.
   */
  async mergeWorktree(projectPath, branchName, targetBranch = null) {
    const isGit = await this.isGitRepo(projectPath);
    if (!isGit) throw new Error('Проект не является Git-репозиторием');

    const info = await this.getGitInfo(projectPath);
    const destination = targetBranch || info.currentBranch || 'master';

    // 1. Ensure working tree in primary project is clean
    if (!info.isClean) {
      throw new Error(`В основной ветке ${destination} есть незакоммиченные изменения. Зафиксируйте их перед слиянием.`);
    }

    // 2. Perform merge in projectPath
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['merge', branchName, '--no-edit', '-m', `Merge worktree '${branchName}' via AgentNexus`],
        { cwd: projectPath, timeout: 15000 }
      );

      return {
        success: true,
        message: stdout.trim() || 'Слияние успешно выполнено'
      };
    } catch (err) {
      try {
        await execFileAsync('git', ['merge', '--abort'], { cwd: projectPath, timeout: 5000 });
      } catch {}
      throw new Error(`Конфликт или ошибка слияния: ${err.message}`);
    }
  },

  /**
   * Safely remove a worktree and optionally delete its branch.
   */
  async removeWorktree(projectPath, worktreePath, branchName, deleteBranch = true) {
    if (!worktreePath) return { success: true };

    try {
      if (fs.existsSync(worktreePath)) {
        await execFileAsync('git', ['worktree', 'remove', '--force', worktreePath], {
          cwd: projectPath,
          timeout: 10000
        });
      }
    } catch (err) {
      console.warn(`[WorktreeManager] Error removing worktree ${worktreePath}:`, err.message);
      // Fallback: remove folder manually if git worktree remove failed
      try {
        if (fs.existsSync(worktreePath)) {
          fs.rmSync(worktreePath, { recursive: true, force: true });
        }
      } catch (rmErr) {
        console.warn(`[WorktreeManager] Could not delete folder ${worktreePath}:`, rmErr.message);
      }
    }

    // Prune stale worktree references
    try {
      await execFileAsync('git', ['worktree', 'prune'], { cwd: projectPath, timeout: 5000 });
    } catch {}

    // Optionally delete branch
    if (deleteBranch && branchName) {
      try {
        await execFileAsync('git', ['branch', '-D', branchName], { cwd: projectPath, timeout: 5000 });
      } catch (err) {
        console.warn(`[WorktreeManager] Could not delete branch ${branchName}:`, err.message);
      }
    }

    return { success: true };
  }
};
