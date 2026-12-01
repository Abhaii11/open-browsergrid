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
import { signJwtHs256, TokenBucketRateLimiter, verifyJwtHs256 } from '../../src/auth.js';
import {
  buildLaunchArgs,
  resolveSessionUserDataDir,
  type LaunchResult,
} from '../../src/browserLauncher.js';
import { HarRecorder } from '../../src/har.js';
import { createLogger } from '../../src/logger.js';
import { normalizeProxyConfig, ProxyPool } from '../../src/proxy.js';
import { createGridServer } from '../../src/server.js';
import type { GridConfig, ProxyConfig, ResolvedGridConfig } from '../../src/types.js';

function createStubLauncher(
  launchedProxies: Array<ProxyConfig | undefined> = [],
  cdpWsUrl?: string
) {
  return async (
    sessionId: string,
    cfg: ResolvedGridConfig,
    profileId?: string,
    proxy?: ProxyConfig
  ): Promise<LaunchResult> => {
    launchedProxies.push(proxy);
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
      wsEndpoint: cdpWsUrl ?? `ws://127.0.0.1:9999/devtools/browser/${sessionId}`,
      cdpPort: 9999,
      userDataDir: resolved.userDataDir,
      persistent: resolved.persistent,
    };
  };
}

test('Phase 5 Unit: Proxy normalization, ProxyPool, LaunchArgs, HAR recorder, JWT, and RateLimiter', () => {
  // Proxy normalization strips embedded credentials for Chromium --proxy-server
  const normalized = normalizeProxyConfig('http://alice:s3cr3t@proxy.internal:8080');
  assert.strictEqual(normalized.server, 'http://proxy.internal:8080');
  assert.strictEqual(normalized.username, 'alice');
  assert.strictEqual(normalized.password, 's3cr3t');

  const launchArgs = buildLaunchArgs(
    '/tmp/u1',
    { headless: true, stealth: true },
    {
      server: 'socks5://127.0.0.1:1080',
      bypass: 'localhost,127.0.0.1',
    }
  );
  assert.ok(launchArgs.includes('--proxy-server=socks5://127.0.0.1:1080'));
  assert.ok(launchArgs.includes('--proxy-bypass-list=localhost,127.0.0.1'));

  // ProxyPool round-robin rotation
  const pool = new ProxyPool(['http://p1:8080', 'http://p2:8080'], 'round-robin');
  assert.strictEqual(pool.next()?.server, 'http://p1:8080');
  assert.strictEqual(pool.next()?.server, 'http://p2:8080');
  assert.strictEqual(pool.next()?.server, 'http://p1:8080');

  // HAR 1.2 recorder
  const har = new HarRecorder();
  har.handleCdpEvent('Network.requestWillBeSent', {
    requestId: 'req-1',
    wallTime: 1700000000,
    timestamp: 100,
    request: { url: 'https://example.com/', method: 'GET', headers: { Accept: 'text/html' } },
  });
  har.handleCdpEvent('Network.responseReceived', {
    requestId: 'req-1',
    response: {
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': 'text/html' },
      mimeType: 'text/html',
    },
  });
  har.handleCdpEvent('Network.loadingFinished', {
    requestId: 'req-1',
    timestamp: 100.25,
    encodedDataLength: 512,
  });
  const harJson = har.toHar();
  assert.strictEqual(harJson.log.version, '1.2');
  assert.strictEqual(harJson.log.entries.length, 1);

  // JWT HS256
  const secret = 'super-secret-jwt-key';
  const validToken = signJwtHs256(
    { sub: 'tenant-1', exp: Math.floor(Date.now() / 1000) + 60 },
    secret
  );
  const expiredToken = signJwtHs256({ sub: 'tenant-1', exp: 1000 }, secret);
  assert.strictEqual(verifyJwtHs256(validToken, secret)?.sub, 'tenant-1');
  assert.strictEqual(verifyJwtHs256(expiredToken, secret), null);
  assert.strictEqual(verifyJwtHs256(validToken, 'wrong-secret'), null);

  // TokenBucketRateLimiter
  const limiter = new TokenBucketRateLimiter();
  assert.strictEqual(limiter.consume('t1', 2, 1000).allowed, true);
  assert.strictEqual(limiter.consume('t1', 2, 1000).allowed, true);
  assert.strictEqual(limiter.consume('t1', 2, 1000).allowed, false);
  assert.strictEqual(limiter.consume('t1', 2, 62_000).allowed, true);
});

test('Phase 5 Integration: Multi-tenant Auth, JWT, Rate Limit, Proxy Pool, HAR, Recording, /ready, /metrics', async (t) => {
  const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bg-phase5-test-'));
  const launchedProxies: Array<ProxyConfig | undefined> = [];

  // Mock browser WS server that emits Target.attachedToTarget, Network.*, Page.screencastFrame, and Fetch.authRequired
  const mockServer = http.createServer();
  const mockWss = new WebSocketServer({ server: mockServer });
  const receivedInternalMethods: string[] = [];
  let providedProxyAuth: Record<string, unknown> | undefined;

  mockWss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
      };
      if (msg.method) {
        receivedInternalMethods.push(msg.method);
      }
      if (msg.method === 'Fetch.continueWithAuth') {
        providedProxyAuth = msg.params;
      }
      if (typeof msg.id === 'number' && msg.method && msg.id < 900_000_000) {
        ws.send(JSON.stringify({ id: msg.id, result: {} }));
      }
    });

    // Simulate attached page + network request + screencast frame + proxy auth challenge
    setTimeout(() => {
      ws.send(
        JSON.stringify({
          method: 'Target.attachedToTarget',
          params: { sessionId: 'cdp-s1', targetInfo: { type: 'page' } },
        })
      );
      ws.send(
        JSON.stringify({
          method: 'Network.requestWillBeSent',
          params: {
            requestId: 'r-1',
            wallTime: 1700000000,
            timestamp: 10,
            request: { url: 'https://example.org/api', method: 'GET', headers: {} },
          },
        })
      );
      ws.send(
        JSON.stringify({
          method: 'Network.responseReceived',
          params: {
            requestId: 'r-1',
            response: { status: 200, statusText: 'OK', headers: {}, mimeType: 'application/json' },
          },
        })
      );
      ws.send(
        JSON.stringify({
          method: 'Network.loadingFinished',
          params: { requestId: 'r-1', timestamp: 10.1, encodedDataLength: 42 },
        })
      );
      ws.send(
        JSON.stringify({
          method: 'Page.screencastFrame',
          sessionId: 'cdp-s1',
          params: { data: Buffer.from('jpeg-frame').toString('base64'), sessionId: 1 },
        })
      );
      ws.send(
        JSON.stringify({
          method: 'Fetch.authRequired',
          sessionId: 'cdp-s1',
          params: { requestId: 'auth-1', authChallenge: { source: 'Proxy' } },
        })
      );
    }, 20);
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const mockPort = (mockServer.address() as AddressInfo).port;
  const mockWsUrl = `ws://127.0.0.1:${mockPort}/devtools/browser/mock`;

  const jwtSecret = 'phase5-jwt-secret';
  const config: GridConfig = {
    port: 0,
    host: '127.0.0.1',
    maxSessions: 5,
    sessionTimeoutMs: 60_000,
    profilesDir: path.join(tempRoot, 'profiles'),
    userDataDirBase: tempRoot,
    headless: true,
    stealth: false,
    logLevel: 'silent',
    jwtSecret,
    apiKeys: [
      { key: 'tenant-a-key', name: 'tenant-a', maxSessions: 1, rateLimitPerMin: 100 },
      { key: 'tenant-b-key', name: 'tenant-b', maxSessions: 2, rateLimitPerMin: 2 },
    ],
    proxyPool: ['http://pooluser:poolpass@proxy1.local:8080', 'socks5://proxy2.local:1080'],
    proxyRotation: 'round-robin',
  };

  const app = createGridServer(config, {
    launcher: createStubLauncher(launchedProxies, mockWsUrl),
    logger: createLogger({ level: 'silent' }),
  });
  await app.start();
  const port = (app.server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await t.test(
      'GET /ready and GET /metrics expose Kubernetes probe and Prometheus metrics',
      async () => {
        const readyRes = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(readyRes.status, 200);
        const readyJson = (await readyRes.json()) as { status: string };
        assert.strictEqual(readyJson.status, 'ready');

        const metricsRes = await fetch(`${baseUrl}/metrics`);
        assert.strictEqual(metricsRes.status, 200);
        const metricsText = await metricsRes.text();
        assert.ok(metricsText.includes('browsergrid_active_sessions 0'));
        assert.ok(metricsText.includes('browsergrid_sessions_created_total 0'));
        assert.ok(metricsText.includes('browsergrid_session_duration_seconds_bucket'));
      }
    );

    await t.test(
      'Multi-tenant API keys enforce per-key session limits and rate limits',
      async () => {
        const unauth = await fetch(`${baseUrl}/api/sessions`);
        assert.strictEqual(unauth.status, 401);

        const clientA = new BrowserGridClient(baseUrl, { apiKey: 'tenant-a-key' });
        const s1 = await clientA.createSession({ id: 'a-1', record: true });
        assert.strictEqual(s1.id, 'a-1');
        // Round-robin proxy assigned from pool
        assert.strictEqual(launchedProxies[0]?.server, 'http://proxy1.local:8080');
        assert.strictEqual(launchedProxies[0]?.username, 'pooluser');

        // Second session for tenant-a hits per-key maxSessions=1 -> 429
        await assert.rejects(
          () => clientA.createSession({ id: 'a-2' }),
          (err: unknown) => err instanceof BrowserGridError && err.statusCode === 429
        );

        // Tenant B has rateLimitPerMin=2 -> 3rd call hits 429
        const clientB = new BrowserGridClient(baseUrl, { apiKey: 'tenant-b-key' });
        await clientB.listSessions();
        await clientB.listSessions();
        await assert.rejects(
          () => clientB.listSessions(),
          (err: unknown) => err instanceof BrowserGridError && err.statusCode === 429
        );

        await clientA.closeSession('a-1');
      }
    );

    await t.test(
      'JWT authentication, HAR export, recorded frames, and proxy auth work end-to-end',
      async () => {
        const jwt = signJwtHs256(
          { sub: 'jwt-tenant', exp: Math.floor(Date.now() / 1000) + 120 },
          jwtSecret
        );
        const jwtClient = new BrowserGridClient(baseUrl, { apiKey: jwt });

        const created = await jwtClient.createSession({
          id: 'har-rec-1',
          record: true,
          proxy: 'http://u1:p1@custom-proxy.local:8888',
        });
        assert.strictEqual(created.id, 'har-rec-1');
        assert.strictEqual(
          launchedProxies[launchedProxies.length - 1]?.server,
          'http://custom-proxy.local:8888'
        );

        // Connect client WS to trigger CDP proxy & mock browser events
        const ws = new WebSocket(`ws://127.0.0.1:${port}/connect/har-rec-1?token=${jwt}`);
        await new Promise<void>((resolve) => ws.once('open', () => resolve()));
        await new Promise((r) => setTimeout(r, 120));

        assert.ok(receivedInternalMethods.includes('Network.enable'));
        assert.ok(receivedInternalMethods.includes('Fetch.enable'));
        assert.strictEqual(
          (providedProxyAuth?.authChallengeResponse as { username?: string } | undefined)?.username,
          'u1'
        );

        const har = (await jwtClient.har('har-rec-1')) as {
          log: { version: string; entries: unknown[] };
        };
        assert.strictEqual(har.log.version, '1.2');
        assert.strictEqual(har.log.entries.length, 1);

        const rec = await jwtClient.recording('har-rec-1');
        assert.strictEqual(rec.recording, true);
        assert.ok(rec.frameCount >= 1);

        ws.close();
        await jwtClient.closeSession('har-rec-1');

        const metricsAfter = await (await fetch(`${baseUrl}/metrics`)).text();
        assert.ok(metricsAfter.includes('browsergrid_sessions_created_total 2'));
        assert.ok(metricsAfter.includes('browsergrid_sessions_closed_total{reason="normal"} 2'));
      }
    );
  } finally {
    await app.stop();
    await new Promise<void>((resolve) =>
      mockWss.close(() => {
        mockServer.closeAllConnections?.();
        mockServer.close(() => resolve());
      })
    );
    await fs.promises.rm(tempRoot, { recursive: true, force: true });
  }
});
