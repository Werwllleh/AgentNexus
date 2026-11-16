/**
 * systemMetrics.js
 * High-performance, lightweight Linux system metrics provider.
 * Gathers CPU, Memory/Swap, Disk, Network I/O, Uptime and Top processes without external heavy daemons.
 */

import os from 'node:os';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

let prevCpu = null;
let prevNet = null;
let cachedMetrics = null;
let lastCacheTime = 0;

/**
 * Format bytes into human readable string
 */
export function formatBytes(bytes, decimals = 1) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * Format uptime into readable string like "12d 4h 32m"
 */
export function formatUptime(seconds) {
  const d = Math.floor(seconds / (3600 * 24));
  const h = Math.floor((seconds % (3600 * 24)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0 || d > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(' ');
}

/**
 * Read CPU usage percentage using ticks delta
 */
function getCpuUsage() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;

  for (const cpu of cpus) {
    for (const type in cpu.times) {
      total += cpu.times[type];
    }
    idle += cpu.times.idle;
  }

  const now = Date.now();
  if (!prevCpu) {
    prevCpu = { idle, total, time: now };
    return {
      usagePercent: 0,
      model: cpus[0]?.model || 'Generic CPU',
      cores: cpus.length,
      loadAvg: os.loadavg().map((v) => Math.round(v * 100) / 100)
    };
  }

  const idleDiff = idle - prevCpu.idle;
  const totalDiff = total - prevCpu.total;
  prevCpu = { idle, total, time: now };

  let usagePercent = 0;
  if (totalDiff > 0) {
    usagePercent = Math.min(100, Math.max(0, Math.round((1 - idleDiff / totalDiff) * 1000) / 10));
  }

  return {
    usagePercent,
    model: cpus[0]?.model || 'Generic CPU',
    cores: cpus.length,
    loadAvg: os.loadavg().map((v) => Math.round(v * 100) / 100)
  };
}

/**
 * Read memory and swap from /proc/meminfo or os fallback
 */
function getMemoryUsage() {
  try {
    if (fs.existsSync('/proc/meminfo')) {
      const content = fs.readFileSync('/proc/meminfo', 'utf8');
      const lines = content.split('\n');
      const data = {};
      for (const line of lines) {
        const m = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/);
        if (m) {
          data[m[1]] = parseInt(m[2], 10) * 1024;
        }
      }

      const total = data.MemTotal || os.totalmem();
      const available = data.MemAvailable !== undefined ? data.MemAvailable : (data.MemFree || os.freemem());
      const used = Math.max(0, total - available);
      const usagePercent = total > 0 ? Math.round((used / total) * 1000) / 10 : 0;

      const swapTotal = data.SwapTotal || 0;
      const swapFree = data.SwapFree !== undefined ? data.SwapFree : 0;
      const swapUsed = Math.max(0, swapTotal - swapFree);
      const swapUsagePercent = swapTotal > 0 ? Math.round((swapUsed / swapTotal) * 1000) / 10 : 0;

      return {
        totalBytes: total,
        availableBytes: available,
        usedBytes: used,
        usagePercent,
        formattedUsed: formatBytes(used),
        formattedTotal: formatBytes(total),
        swapTotalBytes: swapTotal,
        swapUsedBytes: swapUsed,
        swapUsagePercent,
        formattedSwapUsed: formatBytes(swapUsed),
        formattedSwapTotal: formatBytes(swapTotal)
      };
    }
  } catch (err) {
    console.warn('[SystemMetrics] Error reading /proc/meminfo:', err.message);
  }

  // Fallback
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;
  return {
    totalBytes: total,
    availableBytes: free,
    usedBytes: used,
    usagePercent: Math.round((used / total) * 1000) / 10,
    formattedUsed: formatBytes(used),
    formattedTotal: formatBytes(total),
    swapTotalBytes: 0,
    swapUsedBytes: 0,
    swapUsagePercent: 0,
    formattedSwapUsed: '0 B',
    formattedSwapTotal: '0 B'
  };
}

/**
 * Read root disk usage via df -k /
 */
function getDiskUsage() {
  try {
    const raw = execSync('df -k / | tail -n 1', { encoding: 'utf8', timeout: 1500 }).trim();
    const parts = raw.split(/\s+/);
    if (parts.length >= 6) {
      const filesystem = parts[0];
      const totalBytes = parseInt(parts[1], 10) * 1024;
      const usedBytes = parseInt(parts[2], 10) * 1024;
      const availableBytes = parseInt(parts[3], 10) * 1024;
      const usagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;

      return {
        mount: '/',
        filesystem,
        totalBytes,
        usedBytes,
        availableBytes,
        usagePercent,
        formattedUsed: formatBytes(usedBytes),
        formattedTotal: formatBytes(totalBytes),
        formattedAvailable: formatBytes(availableBytes)
      };
    }
  } catch (err) {
    console.warn('[SystemMetrics] Error reading disk usage:', err.message);
  }

  return {
    mount: '/',
    filesystem: 'unknown',
    totalBytes: 0,
    usedBytes: 0,
    availableBytes: 0,
    usagePercent: 0,
    formattedUsed: '0 B',
    formattedTotal: '0 B',
    formattedAvailable: '0 B'
  };
}

/**
 * Read network transfer speeds from /proc/net/dev
 */
function getNetworkStats() {
  try {
    if (fs.existsSync('/proc/net/dev')) {
      const content = fs.readFileSync('/proc/net/dev', 'utf8');
      const lines = content.split('\n');
      let totalRx = 0;
      let totalTx = 0;

      for (let i = 2; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.startsWith('lo:')) continue; // Skip loopback

        const parts = line.split(/\s+/);
        if (parts.length >= 10) {
          const rx = parseInt(parts[1], 10) || 0;
          const tx = parseInt(parts[9], 10) || 0;
          totalRx += rx;
          totalTx += tx;
        }
      }

      const now = Date.now();
      if (!prevNet) {
        prevNet = { rx: totalRx, tx: totalTx, time: now };
        return {
          rxSpeedBytes: 0,
          txSpeedBytes: 0,
          formattedRxSpeed: '0 B/s',
          formattedTxSpeed: '0 B/s'
        };
      }

      const timeDiff = Math.max(0.1, (now - prevNet.time) / 1000);
      const rxSpeed = Math.max(0, Math.round((totalRx - prevNet.rx) / timeDiff));
      const txSpeed = Math.max(0, Math.round((totalTx - prevNet.tx) / timeDiff));

      prevNet = { rx: totalRx, tx: totalTx, time: now };

      return {
        rxSpeedBytes: rxSpeed,
        txSpeedBytes: txSpeed,
        formattedRxSpeed: `${formatBytes(rxSpeed)}/s`,
        formattedTxSpeed: `${formatBytes(txSpeed)}/s`
      };
    }
  } catch (err) {
    console.warn('[SystemMetrics] Error reading /proc/net/dev:', err.message);
  }

  return {
    rxSpeedBytes: 0,
    txSpeedBytes: 0,
    formattedRxSpeed: '0 B/s',
    formattedTxSpeed: '0 B/s'
  };
}

/**
 * Get OS Distribution and Release info
 */
function getOsInfo() {
  let distro = `${os.platform()} ${os.release()}`;
  try {
    if (fs.existsSync('/etc/os-release')) {
      const content = fs.readFileSync('/etc/os-release', 'utf8');
      const match = content.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
      if (match && match[1]) {
        distro = match[1];
      }
    }
  } catch {}

  return {
    distro,
    platform: os.platform(),
    kernel: os.release(),
    arch: os.arch(),
    hostname: os.hostname(),
    uptimeSeconds: Math.floor(os.uptime()),
    formattedUptime: formatUptime(os.uptime())
  };
}

/**
 * Read top 5 active processes by CPU consumption
 */
function getTopProcesses() {
  try {
    const raw = execSync('ps -eo pid,user,%cpu,%mem,comm --sort=-%cpu | head -n 6', {
      encoding: 'utf8',
      timeout: 1000
    }).trim();

    const lines = raw.split('\n');
    const procs = [];
    for (let i = 1; i < lines.length; i++) {
      const parts = lines[i].trim().split(/\s+/);
      if (parts.length >= 5) {
        procs.push({
          pid: parseInt(parts[0], 10),
          user: parts[1],
          cpu: parseFloat(parts[2]),
          mem: parseFloat(parts[3]),
          command: parts.slice(4).join(' ')
        });
      }
    }
    return procs;
  } catch (err) {
    return [];
  }
}

/**
 * Main aggregator with 1-second caching
 */
export function getSystemMetrics(force = false) {
  const now = Date.now();
  if (!force && cachedMetrics && now - lastCacheTime < 1000) {
    return cachedMetrics;
  }

  const cpu = getCpuUsage();
  const memory = getMemoryUsage();
  const disk = getDiskUsage();
  const network = getNetworkStats();
  const osInfo = getOsInfo();
  const topProcesses = getTopProcesses();

  cachedMetrics = {
    os: osInfo,
    cpu,
    memory,
    disk,
    network,
    topProcesses,
    timestamp: now
  };
  lastCacheTime = now;

  return cachedMetrics;
}

// Pre-warm initial delta metrics
getCpuUsage();
getNetworkStats();
