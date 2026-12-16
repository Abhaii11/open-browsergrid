import test from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { WebSocket, WebSocketServer } from 'ws';
import { BrowserGridClient, BrowserGridError } from '../../packages/client/src/index.js';
import { formatAccessibilityTree } from '../../src/a11y.js';
import { resolveSessionUserDataDir, type LaunchResult } from '../../src/browserLauncher.js';
import { createLogger } from '../../src/logger.js';
import { createGridServer } from '../../src/server.js';
import type { GridConfig, ResolvedGridConfig } from '../../src/types.js';

function createMockCdpServer() {
  let cdpPort = 0;
  const receivedCommands: Array<{ method: string; params?: Record<string, unknown> }> = [];

  const server = http.createServer((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'page-1',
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
      const msg = JSON.parse(raw.toString()) as {
        id: number;
        method: string;
        params?: Record<string, unknown>;
      };
      receivedCommands.push({ method: msg.method, params: msg.params });

      if (msg.method === 'Accessibility.getFullAXTree') {
        ws.send(
          JSON.stringify({
            id: msg.id,
            result: {
              nodes: [
                { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Example Domain' } },
                {
                  nodeId: '2',
                  ignored: true,
                  role: { value: 'generic' },
                  name: { value: 'hidden' },
                },
                { nodeId: '3', role: { value: 'generic' }, name: { value: 'wrapper' } },
                { nodeId: '4', role: { value: 'heading' }, name: { value: 'Example Domain' } },
                { nodeId: '5', role: { value: 'link' }, name: { value: 'More information...' } },
              ],
            },
          })
        );
        return;
      }

      if (msg.method === 'Runtime.evaluate') {
        const expr = String(msg.params?.expression || '');
        const value = expr.includes('outerHTML')
          ? '<html><body><h1>Example</h1></body></html>'
          : 'Example';
        ws.send(JSON.stringify({ id: msg.id, result: { result: { type: 'string', value } } }));
        return;
      }

      if (msg.method === 'Page.captureScreenshot') {
        ws.send(
          JSON.stringify({
            id: msg.id,
            result: { data: Buffer.from('png-scrape').toString('base64') },
          })
        );
        return;
      }

      ws.send(JSON.stringify({ id: msg.id, result: {} }));
    });
  });

  return {
    receivedCommands,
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
  return async (
    sessionId: string,
    cfg: ResolvedGridConfig,
    profileId?: string
  ): Promise<LaunchResult> => {
    const resolved = resolveSessionUserDataDir(sessionId, cfg, profileId);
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
      persistent: resolved.persistent,
    };
  };
}

test('AI Agent DX: formatAccessibilityTree compacts CDP AXTree nodes', () => {
  const formatted = formatAccessibilityTree([
    { nodeId: '1', ignored: true, role: { value: 'heading' }, name: { value: 'Skip me' } },
    { nodeId: '2', role: { value: 'generic' }, name: { value: 'Noise container' } },
    { nodeId: '3', role: { value: 'heading' }, name: { value: 'Welcome' } },
    {
      nodeId: '4',
      role: { value: 'textbox' },
      name: { value: 'Email' },
      value: { value: 'a@b.com' },
    },
  ]);

  assert.strictEqual(formatted.nodes.length, 2);
  assert.strictEqual(formatted.text, '[1] heading "Welcome"\n[2] textbox "Email" value="a@b.com"');
});

test('AI Agent DX: /api/sessions/:id/a11y, /api/scrape, and interactive dashboard input', async (t) => {
  const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bg-dx-test-'));
  const mockCdp = createMockCdpServer();
  const cdpPort = await mockCdp.start();

  const config: GridConfig = {
    port: 0,
    host: '127.0.0.1',
    maxSessions: 2,
    sessionTimeoutMs: 60_000,
    profilesDir: path.join(tempRoot, 'profiles'),
    userDataDirBase: tempRoot,
    headless: true,
    stealth: true,
    logLevel: 'silent',
  };

  const app = createGridServer(config, {
    launcher: createStubLauncher(cdpPort),
    logger: createLogger({ level: 'silent' }),
  });
  await app.start();
  const port = (app.server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const client = new BrowserGridClient(baseUrl);

  try {
    await t.test(
      'GET /api/sessions/:id/a11y returns compact accessibility tree JSON & text',
      async () => {
        await client.createSession({ id: 'ax-test' });
        const ax = await client.a11y('ax-test');
        assert.strictEqual(ax.nodeCount, 3);
        assert.ok(ax.text.includes('[2] heading "Example Domain"'));

        const textRes = await fetch(`${baseUrl}/api/sessions/ax-test/a11y?format=text`);
        assert.strictEqual(textRes.status, 200);
        assert.ok((await textRes.text()).includes('[3] link "More information..."'));

        await client.closeSession('ax-test');
      }
    );

    await t.test(
      'POST /api/scrape scrapes a11y, html, text, screenshot and cleans up temp session',
      async () => {
        const a11yRes = await client.scrape({
          url: 'https://example.com',
          format: 'a11y',
          waitMs: 0,
        });
        assert.strictEqual(a11yRes.format, 'a11y');
        assert.strictEqual((a11yRes.data as { nodes: unknown[] }).nodes.length, 3);

        const htmlRes = await client.scrape({
          url: 'https://example.com',
          format: 'html',
          waitMs: 0,
        });
        assert.strictEqual(htmlRes.data, '<html><body><h1>Example</h1></body></html>');

        const shotRes = await client.scrape({
          url: 'https://example.com',
          format: 'screenshot',
          waitMs: 0,
        });
        assert.strictEqual(shotRes.data, Buffer.from('png-scrape').toString('base64'));

        // Temp scrape sessions are automatically closed
        assert.strictEqual((await client.listSessions()).length, 0);

        await assert.rejects(
          () => client.scrape({ url: 'ftp://example.com', waitMs: 0 }),
          (err: unknown) => err instanceof BrowserGridError && err.statusCode === 400
        );
      }
    );

    await t.test(
      'Dashboard WebSocket dispatches click, type, and keydown input events via CDP',
      async () => {
        await client.createSession({ id: 'ctrl-test' });
        mockCdp.receivedCommands.length = 0;

        const ws = new WebSocket(`ws://127.0.0.1:${port}/dashboard/ws`);
        await new Promise<void>((resolve) => ws.once('open', () => resolve()));

        ws.send(
          JSON.stringify({
            type: 'input',
            sessionId: 'ctrl-test',
            event: { kind: 'click', x: 120, y: 240 },
          })
        );
        ws.send(
          JSON.stringify({
            type: 'input',
            sessionId: 'ctrl-test',
            event: { kind: 'type', text: 'hi' },
          })
        );
        ws.send(
          JSON.stringify({
            type: 'input',
            sessionId: 'ctrl-test',
            event: { kind: 'keydown', key: 'Enter' },
          })
        );

        await new Promise((r) => setTimeout(r, 150));

        const methods = mockCdp.receivedCommands.map((c) => c.method);
        assert.ok(methods.includes('Input.dispatchMouseEvent'));
        assert.ok(methods.includes('Input.insertText'));
        assert.ok(methods.includes('Input.dispatchKeyEvent'));

        ws.close();
        await client.closeSession('ctrl-test');
      }
    );
  } finally {
    await app.stop();
    await mockCdp.stop();
    await fs.promises.rm(tempRoot, { recursive: true, force: true });
  }
});
