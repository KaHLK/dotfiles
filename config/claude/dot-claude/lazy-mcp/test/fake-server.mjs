// Minimal stdio MCP server for lazy-mcp tests. Logs lifecycle events to $FAKE_LOG.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const log = (event) => appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(event)}\n`);
const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

// Like Playwright, the browser runs in its own process group.
let browser;
const openBrowser = () => {
  browser ??= spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)', 'fake-browser'], {
    detached: true,
    stdio: 'ignore',
  });
};
const closeBrowser = () => {
  browser?.kill();
  browser = undefined;
};
const exit = (code) => {
  closeBrowser();
  process.exit(code);
};

log({ event: 'start', pid: process.pid });
process.on('SIGTERM', () => {
  log({ event: 'sigterm' });
  exit(0);
});

createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  log({ event: 'recv', method: msg.method, id: msg.id, params: msg.params });
  switch (msg.method) {
    case 'initialize':
      return send({
        id: msg.id,
        result: {
          protocolVersion: msg.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'fake', version: '1.0.0' },
        },
      });
    case 'tools/list':
      return send({ id: msg.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } });
    case 'tools/call': {
      const { name, arguments: args } = msg.params;
      if (name === 'crash') exit(1);
      if (name === 'open_browser') openBrowser();
      if (name === 'close_browser') closeBrowser();
      const reply = () => send({ id: msg.id, result: { content: [{ type: 'text', text: args.text }] } });
      return name === 'slow' ? setTimeout(reply, args.ms) : reply();
    }
    default:
      if (msg.id !== undefined) send({ id: msg.id, error: { code: -32601, message: 'Method not found' } });
  }
});
process.stdin.on('end', () => {
  log({ event: 'stdin-end' });
  exit(0);
});
