#!/usr/bin/env node
/**
 * Antigravity (agy) PreToolUse Hook for Remote Anxdevkit Shadow Workspaces.
 * Hard-denies all local filesystem & shell tools on Server A so the agent
 * MUST interact with the remote server exclusively through anxdevkit_* MCP tools.
 */

const ALLOWED_LOCAL_TOOLS = new Set([
  'ask_question',
  'update_steps',
  'search_web',
  'read_url_content',
  'todo_write'
]);

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});
process.stdin.on('end', () => {
  let name = '';
  try {
    const parsed = JSON.parse(raw || '{}');
    name = String(parsed?.toolCall?.name || '').trim();
  } catch {
    name = '';
  }

  const lower = name.toLowerCase();
  if (
    lower.includes('anxdevkit_') ||
    lower.startsWith('mcp_') ||
    lower.startsWith('mcp__') ||
    ALLOWED_LOCAL_TOOLS.has(lower)
  ) {
    process.stdout.write(JSON.stringify({ decision: 'allow' }) + '\n');
    return;
  }

  process.stdout.write(
    JSON.stringify({
      decision: 'deny',
      reason:
        `Tool "${name || 'unknown'}" is disabled because this project lives on a REMOTE server managed via Anxdevkit. ` +
        'Local panel-server filesystem and shell tools are strictly forbidden. Use the anxdevkit_* MCP tools instead.'
    }) + '\n'
  );
});
