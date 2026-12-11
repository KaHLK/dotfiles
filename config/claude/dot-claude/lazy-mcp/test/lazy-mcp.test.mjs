import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const proxy = join(here, '..', 'lazy-mcp.mjs');
const fake = join(here, 'fake-server.mjs');
const INIT = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } };

let dir;
let sessions;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lazy-mcp-'));
  sessions = [];
});

afterEach(async () => {
  await Promise.all(sessions.map((s) => s.close()));
});

const events = () =>
  existsSync(join(dir, 'log'))
    ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    : [];
const starts = () => events().filter((e) => e.event === 'start').length;
const sigterms = () => events().filter((e) => e.event === 'sigterm').length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(cond, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out: ${cond}`);
    await sleep(20);
  }
}

function open({ idleMs = 60_000, browserIdleMs = 60_000 } = {}) {
  const proc = spawn(process.execPath, [proxy, process.execPath, fake], {
    env: {
      ...process.env,
      FAKE_LOG: join(dir, 'log'),
      LAZY_MCP_CACHE_DIR: dir,
      LAZY_MCP_IDLE_MS: String(idleMs),
      LAZY_MCP_BROWSER_IDLE_MS: String(browserIdleMs),
      LAZY_MCP_BROWSER_PATTERN: 'fake-browser',
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const pending = new Map();
  let nextId = 1;
  const exited = new Promise((r) => proc.on('exit', r));
  createInterface({ input: proc.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  });
  const write = (msg) => proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  const s = {
    proc,
    exited,
    request(method, params) {
      const id = nextId++;
      write({ id, method, params });
      return new Promise((r) => pending.set(id, r));
    },
    notify: (method, params) => write({ method, params }),
    async handshake(init = INIT) {
      const res = await s.request('initialize', init);
      s.notify('notifications/initialized');
      return res;
    },
    async close() {
      proc.stdin.end();
      await exited;
    },
  };
  sessions.push(s);
  return s;
}

async function warmCache() {
  const s = open();
  await s.handshake();
  await s.request('tools/list', {});
  await s.close();
}

test('cold start runs the server and writes the cache', async () => {
  const s = open();
  const init = await s.handshake();
  assert.equal(init.result.serverInfo.name, 'fake');
  const tools = await s.request('tools/list', {});
  assert.deepEqual(tools.result.tools.map((t) => t.name), ['echo']);
  assert.equal(starts(), 1);
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.json')).length, 1);
});

test('warm start answers initialize, tools/list and ping without the server', async () => {
  await warmCache();
  const before = starts();
  const s = open();
  const init = await s.handshake();
  assert.equal(init.result.serverInfo.name, 'fake');
  const tools = await s.request('tools/list', {});
  assert.deepEqual(tools.result.tools.map((t) => t.name), ['echo']);
  assert.deepEqual((await s.request('ping')).result, {});
  await sleep(200);
  assert.equal(starts(), before);
});

test('warm start: unsupported list methods answer locally', async () => {
  await warmCache();
  const before = starts();
  const s = open();
  await s.handshake();
  const res = await s.request('resources/list', {});
  assert.equal(res.error.code, -32601);
  await sleep(100);
  assert.equal(starts(), before);
});

test('tool call starts the server with the client init params', async () => {
  await warmCache();
  const s = open();
  const init = { ...INIT, clientInfo: { name: 'second', version: '1' } };
  await s.handshake(init);
  const res = await s.request('tools/call', { name: 'echo', arguments: { text: 'hi' } });
  assert.equal(res.result.content[0].text, 'hi');
  const inits = events().filter((e) => e.method === 'initialize');
  assert.equal(inits.at(-1).params.clientInfo.name, 'second');
  assert.equal(events().filter((e) => e.method === 'notifications/initialized').length, 2);
});

test('protocol version change misses the cache', async () => {
  await warmCache();
  const before = starts();
  const s = open();
  const res = await s.handshake({ ...INIT, protocolVersion: '2099-01-01' });
  assert.equal(res.result.protocolVersion, '2099-01-01');
  assert.equal(starts(), before + 1);
});

test('idle server stops and starts again on the next call', async () => {
  await warmCache();
  const s = open({ idleMs: 200 });
  await s.handshake();
  await s.request('tools/call', { name: 'echo', arguments: { text: 'a' } });
  const before = starts();
  const stopped = sigterms();
  await until(() => sigterms() > stopped);
  const res = await s.request('tools/call', { name: 'echo', arguments: { text: 'b' } });
  assert.equal(res.result.content[0].text, 'b');
  assert.equal(starts(), before + 1);
});

test('no idle stop while a call runs', async () => {
  await warmCache();
  const s = open({ idleMs: 100 });
  await s.handshake();
  const stopped = sigterms();
  const res = await s.request('tools/call', { name: 'slow', arguments: { text: 'done', ms: 400 } });
  assert.equal(res.result.content[0].text, 'done');
  assert.equal(sigterms(), stopped);
});

test('open browser keeps the server past the idle time, until the browser idle time', async () => {
  await warmCache();
  const s = open({ idleMs: 150, browserIdleMs: 1000 });
  await s.handshake();
  const stopped = sigterms();
  const opened = Date.now();
  await s.request('tools/call', { name: 'open_browser', arguments: {} });
  await sleep(600);
  assert.equal(sigterms(), stopped, 'stopped while the browser was open');
  await until(() => sigterms() > stopped, 3000);
  assert.ok(Date.now() - opened >= 1000, 'stopped before the browser idle time');
});

test('closed browser: server stops after the normal idle time', async () => {
  await warmCache();
  const s = open({ idleMs: 150, browserIdleMs: 60_000 });
  await s.handshake();
  const stopped = sigterms();
  await s.request('tools/call', { name: 'open_browser', arguments: {} });
  await s.request('tools/call', { name: 'close_browser', arguments: {} });
  await until(() => sigterms() > stopped, 1500);
});

test('browser closed outside the server: stop at the next check', async () => {
  await warmCache();
  const s = open({ idleMs: 150, browserIdleMs: 60_000 });
  await s.handshake();
  const stopped = sigterms();
  await s.request('tools/call', { name: 'open_browser', arguments: {} });
  await sleep(400);
  assert.equal(sigterms(), stopped);
  execSync('pkill -f fake-browser');
  await until(() => sigterms() > stopped, 1500);
});

test('server crash fails the open call, next call starts it again', async () => {
  await warmCache();
  const s = open();
  await s.handshake();
  const res = await s.request('tools/call', { name: 'crash', arguments: {} });
  assert.equal(res.error.code, -32603);
  const ok = await s.request('tools/call', { name: 'echo', arguments: { text: 'back' } });
  assert.equal(ok.result.content[0].text, 'back');
});

test('client disconnect stops the server and the proxy', async () => {
  const s = open();
  await s.handshake();
  await s.close();
  await until(() => events().some((e) => e.event === 'stdin-end' || e.event === 'sigterm'));
});
