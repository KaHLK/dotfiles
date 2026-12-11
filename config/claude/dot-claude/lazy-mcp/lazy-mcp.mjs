#!/usr/bin/env node
// Stdio MCP proxy. Starts the real server at the first request it cannot answer
// from cache, stops it after LAZY_MCP_IDLE_MS (default 5 min) without traffic.
// While the server has a browser process below it (LAZY_MCP_BROWSER_PATTERN, matched
// against its command line), the limit is LAZY_MCP_BROWSER_IDLE_MS (default 60 min):
// an agent can keep a page open, but a forgotten browser does not stay forever.
// initialize and tools/list come from a cache that each real start refreshes.
//
// usage: lazy-mcp.mjs <command> [args...]
// e.g.:  claude mcp add -s user playwright -- node ~/.claude/lazy-mcp/lazy-mcp.mjs npx @playwright/mcp@latest
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  process.stderr.write('usage: lazy-mcp <command> [args...]\n');
  process.exit(64);
}

const IDLE_MS = Number(process.env.LAZY_MCP_IDLE_MS ?? 300_000);
const BROWSER_IDLE_MS = Number(process.env.LAZY_MCP_BROWSER_IDLE_MS ?? 3_600_000);
// Browser executable paths, not names: the server's own args can hold "--browser chrome".
const BROWSER_PATTERN = new RegExp(
  process.env.LAZY_MCP_BROWSER_PATTERN ?? 'ms-playwright|Google Chrome|Microsoft Edge|/opt/google/chrome|/opt/microsoft/msedge',
);
const KILL_GRACE_MS = 5_000;
const cacheDir =
  process.env.LAZY_MCP_CACHE_DIR ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'lazy-mcp');
const cachePath = join(cacheDir, `${createHash('sha256').update(JSON.stringify([cmd, ...args])).digest('hex').slice(0, 16)}.json`);

// Capabilities the client may probe at start; answer "not found" locally when the server lacks them.
const PROBES = { 'resources/list': 'resources', 'resources/templates/list': 'resources', 'prompts/list': 'prompts' };

let cache = readCache();
let clientInit; // params of the client's initialize, replayed on every real start
let child; // { proc, ready, started, queue, inflight, internal }
let idleTimer;
let lastActivity = 0;
let internalId = 0;

const log = (text) => process.stderr.write(`lazy-mcp: ${text}\n`);
const toClient = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
const reply = (id, result) => toClient({ id, result });
const fail = (id, code, message) => toClient({ id, error: { code, message } });
const cacheHit = () => cache && cache.requested === clientInit?.protocolVersion;

function readCache() {
  try {
    return JSON.parse(readFileSync(cachePath, 'utf8'));
  } catch {
    return undefined;
  }
}

function writeCache(next) {
  cache = next;
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(`${cachePath}.tmp`, JSON.stringify(next));
    renameSync(`${cachePath}.tmp`, cachePath);
  } catch (err) {
    log(`cache write failed: ${err.message}`);
  }
}

function writeChild(c, msg) {
  c.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
}

function internal(c, method, params) {
  const id = `lazy-mcp:${++internalId}`;
  writeChild(c, { id, method, params });
  return new Promise((resolve, reject) => c.internal.set(id, { resolve, reject }));
}

function ensureChild() {
  if (child) return child.ready;
  const proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'], detached: true });
  const c = { proc, started: false, queue: [], inflight: new Set(), internal: new Map() };
  child = c;
  proc.stdin.on('error', () => {});
  createInterface({ input: proc.stdout }).on('line', (line) => onChild(c, line));
  const onGone = (reason) => {
    if (c.gone) return;
    c.gone = true;
    if (child === c) child = undefined;
    for (const id of c.inflight) fail(id, -32603, `lazy-mcp: server ${reason}`);
    for (const msg of c.queue) if (msg.id !== undefined && msg.method) fail(msg.id, -32603, `lazy-mcp: server ${reason}`);
    for (const p of c.internal.values()) p.reject(new Error(`server ${reason}`));
    clearTimeout(idleTimer);
  };
  proc.on('exit', (code, signal) => onGone(`exited (${signal ?? code})`));
  proc.on('error', (err) => onGone(`failed to start: ${err.message}`));
  c.ready = (async () => {
    const init = await internal(c, 'initialize', clientInit);
    writeChild(c, { method: 'notifications/initialized' });
    const tools = await internal(c, 'tools/list', {}).catch(() => undefined);
    writeCache({ requested: clientInit?.protocolVersion, init, tools });
    c.started = true;
    for (const msg of c.queue.splice(0)) forward(c, msg);
    touch();
    return init;
  })();
  c.ready.catch((err) => {
    // initialize was refused while the process lives: stop it and fail what waits
    if (child !== c) return;
    onGone(`refused initialize: ${err.message}`);
    kill(c);
  });
  return c.ready;
}

function forward(c, msg) {
  if (msg.id !== undefined && msg.method) c.inflight.add(msg.id);
  writeChild(c, msg);
}

function toServer(msg) {
  if (child?.started) return forward(child, msg);
  ensureChild().catch(() => {});
  child?.queue.push(msg);
}

function stopChild() {
  const c = child;
  if (!c) return;
  child = undefined;
  c.gone = true;
  clearTimeout(idleTimer);
  kill(c);
}

// The server runs in its own process group, so this also reaches what npx starts.
function kill(c) {
  try {
    process.kill(-c.proc.pid, 'SIGTERM');
  } catch {}
  setTimeout(() => {
    try {
      process.kill(-c.proc.pid, 'SIGKILL');
    } catch {}
  }, KILL_GRACE_MS).unref();
}

function touch() {
  lastActivity = Date.now();
  arm(IDLE_MS);
}

function arm(ms) {
  clearTimeout(idleTimer);
  if (child) idleTimer = setTimeout(checkIdle, ms);
}

async function checkIdle() {
  const c = child;
  if (!c) return;
  if (!c.started || c.inflight.size > 0) return arm(IDLE_MS);
  const since = lastActivity;
  const left = BROWSER_IDLE_MS - (Date.now() - since);
  const keep = left > 0 && (await hasBrowser(c.proc.pid));
  if (child !== c || lastActivity !== since) return; // traffic during the check re-armed the timer
  // Check again at least each IDLE_MS, so a browser closed by hand stops the server soon.
  if (keep) arm(Math.min(IDLE_MS, left));
  else stopChild();
}

// True when a process below pid has a command line that matches BROWSER_PATTERN.
function hasBrowser(pid) {
  return new Promise((resolve) => {
    execFile('ps', ['-Ao', 'pid=,ppid=,args='], { maxBuffer: 64 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve(false);
      const kids = new Map();
      for (const line of out.split('\n')) {
        const m = line.match(/^\s*(\d+)\s+(\d+)\s(.*)$/);
        if (!m) continue;
        const list = kids.get(Number(m[2])) ?? [];
        list.push({ pid: Number(m[1]), args: m[3] });
        kids.set(Number(m[2]), list);
      }
      const todo = [pid];
      while (todo.length) {
        for (const k of kids.get(todo.pop()) ?? []) {
          if (BROWSER_PATTERN.test(k.args)) return resolve(true);
          todo.push(k.pid);
        }
      }
      resolve(false);
    });
  });
}

function onChild(c, line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return log(`bad line from server: ${line.slice(0, 200)}`);
  }
  if (msg.method === undefined && c.internal.has(msg.id)) {
    const p = c.internal.get(msg.id);
    c.internal.delete(msg.id);
    return msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
  }
  if (c !== child) return;
  if (msg.method === undefined) c.inflight.delete(msg.id);
  if (msg.method === 'notifications/tools/list_changed' && cache) writeCache({ ...cache, tools: undefined });
  touch();
  process.stdout.write(`${line}\n`);
}

function onClient(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return log(`bad line from client: ${line.slice(0, 200)}`);
  }
  touch();
  const { id, method, params } = msg;
  if (method === undefined) return child && toServer(msg); // response to a server request
  if (id === undefined) {
    if (method === 'notifications/initialized') return; // the proxy sends its own on each start
    return child && toServer(msg);
  }
  if (child) {
    if (method === 'initialize') clientInit = params;
    if (method === 'ping' && !child.started) return reply(id, {});
    return toServer(msg);
  }
  switch (method) {
    case 'initialize':
      clientInit = params;
      if (cacheHit() && cache.init) return reply(id, cache.init);
      return ensureChild().then(
        (init) => reply(id, init),
        (err) => fail(id, -32603, `lazy-mcp: ${err.message}`),
      );
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      if (!params?.cursor && cacheHit() && cache.tools) return reply(id, cache.tools);
      break;
    default:
      if (PROBES[method] && cacheHit() && !cache.init?.capabilities?.[PROBES[method]])
        return fail(id, -32601, 'Method not found');
  }
  toServer(msg);
}

function shutdown() {
  stopChild();
  process.exit(0);
}

process.stdout.on('error', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
createInterface({ input: process.stdin }).on('line', onClient).on('close', shutdown);
