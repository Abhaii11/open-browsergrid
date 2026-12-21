import test from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { resolveSessionUserDataDir, type LaunchResult } from '../../src/browserLauncher.js';
import { createLogger } from '../../src/logger.js';
import { startMcpStdioServer } from '../../src/mcp.js';
import { createGridServer } from '../../src/server.js';
import type { GridConfig, ResolvedGridConfig } from '../../src/types.js';

function createMockCdpServer() {
  let cdpPort = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'p1',
            type: 'page',
            webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/devtools/page/1`,
          },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as { id: number; method: string };
      if (msg.method === 'Accessibility.getFullAXTree') {
        ws.send(
          JSON.stringify({
            id: msg.id,
            result: {
              nodes: [{ nodeId: '1', role: { value: 'heading' }, name: { value: 'MCP Works' } }],
            },
          })
        );
        return;
      }
      if (msg.method === 'Page.captureScreenshot') {
        ws.send(
          JSON.stringify({
            id: msg.id,
            result: { data: Buffer.from('mcp-png').toString('base64') },
          })
        );
        return;
      }
      ws.send(JSON.stringify({ id: msg.id, result: {} }));
    });
  });

  return {
    start: () =>
      new Promise<number>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          cdpPort = (server.address() as AddressInfo).port;
          resolve(cdpPort);
        });
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        wss.close(() => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        });
      }),
  };
}

function createStubLauncher(cdpPort: number) {
  return async (sessionId: string, cfg: ResolvedGridConfig): Promise<LaunchResult> => {
    const resolved = resolveSessionUserDataDir(sessionId, cfg);
    await fs.promises.mkdir(resolved.userDataDir, { recursive: true });
    const child = new EventEmitter() as ChildProcess & EventEmitter;
    let exitCode: number | null = null;
    Object.defineProperty(child, 'exitCode', { get: () => exitCode });
    Object.defineProperty(child, 'signalCode', { get: () => null });
    child.kill = (() => {
      exitCode = 0;
      setImmediate(() => child.emit('exit', 0, null));
      return true;
    }) as ChildProcess['kill'];
    return {
      process: child,
      wsEndpoint: `ws://127.0.0.1:${cdpPort}/devtools/browser/${sessionId}`,
      cdpPort,
      userDataDir: resolved.userDataDir,
      persistent: false,
    };
  };
}

test('MCP stdio server handles initialize, tools/list, scrape, session, and screenshot', async () => {
  const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bg-mcp-test-'));
  const mockCdp = createMockCdpServer();
  const cdpPort = await mockCdp.start();

  const config: GridConfig = {
    port: 0,
    host: '127.0.0.1',
    maxSessions: 2,
    sessionTimeoutMs: 60_000,
    userDataDirBase: tempRoot,
    profilesDir: path.join(tempRoot, 'profiles'),
    headless: true,
    stealth: false,
    logLevel: 'silent',
  };

  const app = createGridServer(config, {
    launcher: createStubLauncher(cdpPort),
    logger: createLogger({ level: 'silent' }),
  });
  await app.start();
  const port = (app.server.address() as AddressInfo).port;

  const input = new PassThrough();
  const output = new PassThrough();
  const responses: Array<Record<string, unknown>> = [];
  output.on('data', (chunk: Buffer) => {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim()) responses.push(JSON.parse(line) as Record<string, unknown>);
    }
  });

  const mcp = startMcpStdioServer({ baseUrl: `http://127.0.0.1:${port}`, input, output });

  const rpc = async (id: number, method: string, params?: Record<string, unknown>) => {
    const startLen = responses.length;
    input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    while (responses.length <= startLen) {
      await new Promise((r) => setTimeout(r, 15));
    }
    return responses[responses.length - 1];
  };

  try {
    const init = (await rpc(1, 'initialize')) as { result: { serverInfo: { name: string } } };
    assert.strictEqual(init.result.serverInfo.name, 'open-browsergrid');

    const tools = (await rpc(2, 'tools/list')) as { result: { tools: Array<{ name: string }> } };
    assert.ok(tools.result.tools.some((t) => t.name === 'browser_scrape'));

    const scrape = (await rpc(3, 'tools/call', {
      name: 'browser_scrape',
      arguments: { url: 'https://example.com', format: 'a11y', waitMs: 0 },
    })) as { result: { content: Array<{ text: string }> } };
    assert.ok(scrape.result.content[0].text.includes('[1] heading \\"MCP Works\\"'));

    await rpc(4, 'tools/call', { name: 'browser_session_create', arguments: { id: 'mcp-s1' } });
    const shot = (await rpc(5, 'tools/call', {
      name: 'browser_screenshot',
      arguments: { sessionId: 'mcp-s1' },
    })) as { result: { content: Array<{ type: string; data: string }> } };
    assert.strictEqual(shot.result.content[0].type, 'image');
    assert.strictEqual(Buffer.from(shot.result.content[0].data, 'base64').toString(), 'mcp-png');

    await rpc(6, 'tools/call', {
      name: 'browser_session_close',
      arguments: { sessionId: 'mcp-s1' },
    });
  } finally {
    mcp.close();
    await app.stop();
    await mockCdp.stop();
    await fs.promises.rm(tempRoot, { recursive: true, force: true });
  }
});
