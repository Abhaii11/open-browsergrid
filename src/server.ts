import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { formatAccessibilityTree, type RawAXNode } from './a11y.js';
import {
  authenticateToken,
  extractBearerToken,
  hasAuthConfigured,
  TokenBucketRateLimiter,
} from './auth.js';
import { getDebuggerUrl, sendCdpCommand } from './cdpClient.js';
import { resolveGridConfig } from './config.js';
import { getDashboardHtml } from './dashboard.js';
import { createLogger, type Logger } from './logger.js';
import { getOpenApiSpec } from './openapi.js';
import { normalizeProxyConfig } from './proxy.js';
import { SessionManager, type SessionManagerDeps } from './sessionManager.js';
import {
  InvalidSessionIdError,
  ProfileInUseError,
  QueueFullError,
  QueueTimeoutError,
  TenantSessionLimitError,
  type AuthIdentity,
  type CreateSessionOptions,
  type GridConfig,
  type StealthOptions,
  type StealthPreset,
} from './types.js';

const MAX_BODY_BYTES = 64 * 1024;
const VALID_PRESETS = new Set<StealthPreset>(['auto', 'macos', 'windows', 'linux']);

function parseRequestUrl(rawUrl?: string): URL {
  try {
    return new URL(rawUrl || '/', 'http://localhost');
  } catch {
    return new URL('/', 'http://localhost');
  }
}

class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new BadRequestError(`Request body exceeds ${MAX_BODY_BYTES} byte limit`);
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestError('Invalid JSON request body');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BadRequestError('Request body must be a JSON object');
  }

  return parsed as Record<string, unknown>;
}

function parseStealthOptionsFromBody(raw: unknown): StealthOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestError('Field "stealth" must be an options object');
  }
  const obj = raw as Record<string, unknown>;
  const stealth: StealthOptions = {};

  if (obj.preset !== undefined) {
    if (typeof obj.preset !== 'string' || !VALID_PRESETS.has(obj.preset as StealthPreset)) {
      throw new BadRequestError(
        'Field "stealth.preset" must be one of auto | macos | windows | linux'
      );
    }
    stealth.preset = obj.preset as StealthPreset;
  }
  if (obj.userAgent !== undefined) {
    if (typeof obj.userAgent !== 'string' || obj.userAgent.length === 0) {
      throw new BadRequestError('Field "stealth.userAgent" must be a non-empty string');
    }
    stealth.userAgent = obj.userAgent;
  }
  if (obj.locale !== undefined) {
    if (typeof obj.locale !== 'string' || obj.locale.length === 0) {
      throw new BadRequestError('Field "stealth.locale" must be a non-empty string');
    }
    stealth.locale = obj.locale;
  }
  if (obj.timezone !== undefined) {
    if (typeof obj.timezone !== 'string' || obj.timezone.length === 0) {
      throw new BadRequestError('Field "stealth.timezone" must be a non-empty string');
    }
    stealth.timezone = obj.timezone;
  }
  if (obj.seed !== undefined) {
    if (typeof obj.seed !== 'number' || !Number.isInteger(obj.seed) || obj.seed < 0) {
      throw new BadRequestError('Field "stealth.seed" must be a non-negative integer');
    }
    stealth.seed = obj.seed;
  }

  return stealth;
}

function parseSessionOptionsFromBody(body: Record<string, unknown>): CreateSessionOptions {
  const options: CreateSessionOptions = {};

  if (body.id !== undefined) {
    if (typeof body.id !== 'string') {
      throw new BadRequestError('Field "id" must be a string');
    }
    options.id = body.id;
  }

  if (body.profileId !== undefined) {
    if (typeof body.profileId !== 'string') {
      throw new BadRequestError('Field "profileId" must be a string');
    }
    options.profileId = body.profileId;
  }

  if (body.timeoutMs !== undefined) {
    if (
      typeof body.timeoutMs !== 'number' ||
      !Number.isFinite(body.timeoutMs) ||
      body.timeoutMs < 1000
    ) {
      throw new BadRequestError('Field "timeoutMs" must be a number >= 1000');
    }
    options.timeoutMs = Math.floor(body.timeoutMs);
  }

  if (body.stealth !== undefined) {
    options.stealthOptions = parseStealthOptionsFromBody(body.stealth);
  }

  if (body.proxy !== undefined) {
    try {
      if (typeof body.proxy === 'string') {
        options.proxy = normalizeProxyConfig(body.proxy);
      } else if (body.proxy && typeof body.proxy === 'object' && !Array.isArray(body.proxy)) {
        const p = body.proxy as Record<string, unknown>;
        if (typeof p.server !== 'string') {
          throw new BadRequestError('Field "proxy.server" must be a string');
        }
        options.proxy = normalizeProxyConfig({
          server: p.server,
          username: typeof p.username === 'string' ? p.username : undefined,
          password: typeof p.password === 'string' ? p.password : undefined,
          bypass: typeof p.bypass === 'string' ? p.bypass : undefined,
        });
      } else {
        throw new BadRequestError('Field "proxy" must be a URL string or proxy config object');
      }
    } catch (err) {
      throw new BadRequestError(err instanceof Error ? err.message : String(err));
    }
  }

  if (body.record !== undefined) {
    if (typeof body.record !== 'boolean') {
      throw new BadRequestError('Field "record" must be a boolean');
    }
    options.record = body.record;
  }

  if (body.recordHar !== undefined) {
    if (typeof body.recordHar !== 'boolean') {
      throw new BadRequestError('Field "recordHar" must be a boolean');
    }
    options.recordHar = body.recordHar;
  }

  if (body.metadata !== undefined) {
    if (!body.metadata || typeof body.metadata !== 'object' || Array.isArray(body.metadata)) {
      throw new BadRequestError('Field "metadata" must be a key-value object');
    }
    const entries = Object.entries(body.metadata as Record<string, unknown>);
    if (entries.length > 20) {
      throw new BadRequestError('Field "metadata" supports at most 20 keys');
    }
    const metadata: Record<string, string> = {};
    for (const [key, value] of entries) {
      metadata[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }
    options.metadata = metadata;
  }

  return options;
}

function parseSessionOptionsFromWs(
  pathname: string,
  parsedUrl: URL,
  headers: http.IncomingHttpHeaders
): CreateSessionOptions {
  const options: CreateSessionOptions = {};

  if (pathname.startsWith('/connect/')) {
    const rawId = pathname.slice('/connect/'.length).split('/')[0];
    if (rawId) {
      options.id = rawId;
    }
  } else {
    const queryId = parsedUrl.searchParams.get('sessionId');
    if (queryId) {
      options.id = queryId;
    }
  }

  const profileId = parsedUrl.searchParams.get('profileId');
  if (profileId) {
    options.profileId = profileId;
  }

  const rawTimeout =
    parsedUrl.searchParams.get('timeoutMs') ??
    (typeof headers['x-session-timeout'] === 'string' ? headers['x-session-timeout'] : undefined);
  if (rawTimeout) {
    const parsed = Number.parseInt(rawTimeout, 10);
    if (!Number.isNaN(parsed) && parsed >= 1000) {
      options.timeoutMs = parsed;
    }
  }

  const stealthOptions: StealthOptions = {};
  const preset = parsedUrl.searchParams.get('preset');
  if (preset && VALID_PRESETS.has(preset as StealthPreset)) {
    stealthOptions.preset = preset as StealthPreset;
  }
  const locale = parsedUrl.searchParams.get('locale');
  if (locale) stealthOptions.locale = locale;
  const timezone = parsedUrl.searchParams.get('timezone');
  if (timezone) stealthOptions.timezone = timezone;
  const userAgent = parsedUrl.searchParams.get('userAgent');
  if (userAgent) stealthOptions.userAgent = userAgent;

  if (Object.keys(stealthOptions).length > 0) {
    options.stealthOptions = stealthOptions;
  }

  const metadata: Record<string, string> = {};
  for (const [key, value] of parsedUrl.searchParams.entries()) {
    if (key.startsWith('tag_') && key.length > 4) {
      metadata[key.slice(4)] = value;
    } else if (key.startsWith('meta_') && key.length > 5) {
      metadata[key.slice(5)] = value;
    }
  }
  if (Object.keys(metadata).length > 0) {
    options.metadata = metadata;
  }

  return options;
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export interface GridServerDeps extends SessionManagerDeps {
  sessionManager?: SessionManager;
}

export function createGridServer(userConfig: GridConfig, deps: GridServerDeps = {}) {
  const config = resolveGridConfig(userConfig);
  const logger: Logger =
    deps.logger ??
    createLogger({
      level: config.logLevel,
      format: config.logFormat,
      bindings: { component: 'server' },
    });

  const sessionManager =
    deps.sessionManager ??
    new SessionManager(config, {
      launcher: deps.launcher,
      getMemoryMb: deps.getMemoryMb,
      logger: logger.child({ component: 'sessionManager' }),
    });

  let boundPort = config.port;
  const rateLimiter = new TokenBucketRateLimiter();

  const server = http.createServer(async (req, res) => {
    const parsed = parseRequestUrl(req.url);
    const pathname = parsed.pathname || '/';

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let authIdentity: AuthIdentity = {
      tenantId: 'public',
      method: 'public',
      rateLimitPerMin: config.rateLimitPerMin || undefined,
    };

    if (pathname.startsWith('/api')) {
      const token = extractBearerToken(req.headers);
      const verified = authenticateToken(token, config);
      if (!verified) {
        sendJson(res, 401, { error: 'Unauthorized: Invalid API key' });
        return;
      }
      authIdentity = verified;

      if (authIdentity.rateLimitPerMin) {
        const rateResult = rateLimiter.consume(authIdentity.tenantId, authIdentity.rateLimitPerMin);
        if (!rateResult.allowed) {
          res.setHeader('Retry-After', String(rateResult.retryAfterSeconds));
          sendJson(res, 429, {
            error: `Rate limit exceeded. Retry after ${rateResult.retryAfterSeconds}s`,
          });
          return;
        }
      }
    }

    if (pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(getDashboardHtml(boundPort));
      return;
    }

    if (pathname === '/openapi.json' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(getOpenApiSpec(boundPort), null, 2));
      return;
    }

    if ((pathname === '/health' || pathname === '/api/health') && req.method === 'GET') {
      const stats = sessionManager.getStats();
      sendJson(res, 200, {
        status: 'ok',
        version: '0.3.0',
        ...stats,
        uptime: process.uptime(),
      });
      return;
    }

    if (pathname === '/ready' && req.method === 'GET') {
      if (sessionManager.isShuttingDown()) {
        sendJson(res, 503, { status: 'shutting_down' });
        return;
      }
      sendJson(res, 200, { status: 'ready', ...sessionManager.getStats() });
      return;
    }

    if (pathname === '/metrics' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(sessionManager.renderPrometheusMetrics());
      return;
    }

    if (pathname === '/api/sessions' && req.method === 'GET') {
      sendJson(res, 200, sessionManager.getSummaries());
      return;
    }

    if (pathname === '/api/sessions' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const options = parseSessionOptionsFromBody(body);
        options.ownerId = authIdentity.tenantId;
        const session = await sessionManager.createSession(options, authIdentity.maxSessions);
        sendJson(res, 201, {
          id: session.id,
          profileId: session.profileId,
          persistent: session.persistent,
          wsEndpoint: `ws://${config.host}:${boundPort}/connect/${session.id}`,
          status: session.status,
          createdAt: session.createdAt,
          timeoutMs: session.timeoutMs,
          metadata: session.metadata,
          proxy: session.proxy ? { server: session.proxy.server } : undefined,
          record: Boolean(session.record),
          stealth: session.stealthProfile
            ? {
                preset: session.stealthProfile.preset,
                locale: session.stealthProfile.locale,
                timezone: session.stealthProfile.timezone,
                webglRenderer: session.stealthProfile.webglRenderer,
              }
            : undefined,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof BadRequestError || err instanceof InvalidSessionIdError) {
          sendJson(res, 400, { error: message });
        } else if (err instanceof ProfileInUseError) {
          sendJson(res, 409, { error: message });
        } else if (err instanceof QueueFullError || err instanceof TenantSessionLimitError) {
          sendJson(res, 429, { error: message });
        } else if (err instanceof QueueTimeoutError) {
          sendJson(res, 503, { error: message });
        } else {
          logger.error('Failed to create session via API', { err });
          sendJson(res, 500, { error: message });
        }
      }
      return;
    }

    if (pathname === '/api/scrape' && req.method === 'POST') {
      const startedAt = Date.now();
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch (err: unknown) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        return;
      }

      if (typeof body.url !== 'string' || !body.url.trim()) {
        sendJson(res, 400, { error: 'Field "url" is required and must be a URL string' });
        return;
      }

      let targetUrl: URL;
      try {
        targetUrl = new URL(body.url.trim());
      } catch {
        sendJson(res, 400, { error: 'Field "url" must be a valid URL' });
        return;
      }
      if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
        sendJson(res, 400, { error: 'Field "url" must use http:// or https://' });
        return;
      }

      const format = typeof body.format === 'string' ? body.format : 'a11y';
      if (!new Set(['a11y', 'html', 'text', 'screenshot']).has(format)) {
        sendJson(res, 400, {
          error: 'Field "format" must be one of a11y | html | text | screenshot',
        });
        return;
      }

      const waitMs =
        typeof body.waitMs === 'number' && Number.isFinite(body.waitMs)
          ? Math.max(0, Math.min(Math.floor(body.waitMs), 10_000))
          : 1500;

      let options: CreateSessionOptions;
      try {
        options = parseSessionOptionsFromBody(body);
        options.ownerId = authIdentity.tenantId;
      } catch (err: unknown) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        return;
      }

      let tempSessionId: string | undefined;
      try {
        const session = await sessionManager.createSession(options, authIdentity.maxSessions);
        tempSessionId = session.id;
        const debuggerUrl = await getDebuggerUrl(session.cdpPort);
        await sendCdpCommand(debuggerUrl, 'Page.enable', {});
        await sendCdpCommand(debuggerUrl, 'Page.navigate', { url: targetUrl.toString() });
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }

        let data: unknown;
        if (format === 'screenshot') {
          const shot = (await sendCdpCommand(debuggerUrl, 'Page.captureScreenshot', {
            format: 'png',
            fromSurface: true,
          })) as { data: string };
          data = shot.data;
        } else if (format === 'html') {
          const evalRes = (await sendCdpCommand(debuggerUrl, 'Runtime.evaluate', {
            expression: 'document.documentElement.outerHTML',
            returnByValue: true,
          })) as { result?: { value?: string } };
          data = evalRes.result?.value ?? '';
        } else if (format === 'text') {
          const evalRes = (await sendCdpCommand(debuggerUrl, 'Runtime.evaluate', {
            expression: 'document.body?.innerText || ""',
            returnByValue: true,
          })) as { result?: { value?: string } };
          data = evalRes.result?.value ?? '';
        } else {
          const axRes = (await sendCdpCommand(debuggerUrl, 'Accessibility.getFullAXTree', {})) as {
            nodes?: RawAXNode[];
          };
          data = formatAccessibilityTree(axRes.nodes ?? []);
        }

        sendJson(res, 200, {
          url: targetUrl.toString(),
          format,
          data,
          durationMs: Date.now() - startedAt,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof QueueFullError || err instanceof TenantSessionLimitError) {
          sendJson(res, 429, { error: message });
        } else if (err instanceof QueueTimeoutError) {
          sendJson(res, 503, { error: message });
        } else {
          sendJson(res, 502, { error: `Scrape failed: ${message}` });
        }
      } finally {
        if (tempSessionId) {
          await sessionManager.closeSession(tempSessionId).catch(() => {
            /* ignore cleanup failure */
          });
        }
      }
      return;
    }

    if (pathname.startsWith('/api/sessions/')) {
      const afterPrefix = pathname.slice('/api/sessions/'.length);
      const sessionId = afterPrefix.split('/')[0];
      const subpath = afterPrefix.slice(sessionId.length); // e.g. '/screenshot' or '/execute' or ''

      if (!sessionId) {
        sendJson(res, 400, { error: 'Missing session ID' });
        return;
      }

      // GET /api/sessions/:id/screenshot — capture PNG via CDP
      if (subpath === '/screenshot' && req.method === 'GET') {
        const session = sessionManager.getSession(sessionId);
        if (!session) {
          sendJson(res, 404, { error: `Session ${sessionId} not found` });
          return;
        }
        if (session.status !== 'ready' && session.status !== 'active') {
          sendJson(res, 503, {
            error: `Session ${sessionId} is not ready (status: ${session.status})`,
          });
          return;
        }
        try {
          const debuggerUrl = await getDebuggerUrl(session.cdpPort);
          const result = (await sendCdpCommand(debuggerUrl, 'Page.captureScreenshot', {
            format: 'png',
            fromSurface: true,
          })) as { data: string };
          const imgBuf = Buffer.from(result.data, 'base64');
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Content-Length': imgBuf.length,
            'Cache-Control': 'no-cache',
          });
          res.end(imgBuf);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          logger.warn('Screenshot failed', { sessionId, err });
          sendJson(res, 503, { error: `Screenshot failed: ${message}` });
        }
        return;
      }

      // POST /api/sessions/:id/execute — run arbitrary CDP command
      if (subpath === '/execute' && req.method === 'POST') {
        const session = sessionManager.getSession(sessionId);
        if (!session) {
          sendJson(res, 404, { error: `Session ${sessionId} not found` });
          return;
        }
        if (session.status !== 'ready' && session.status !== 'active') {
          sendJson(res, 503, {
            error: `Session ${sessionId} is not ready (status: ${session.status})`,
          });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err: unknown) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          return;
        }
        if (!body.method || typeof body.method !== 'string') {
          sendJson(res, 400, { error: 'Field "method" is required and must be a string' });
          return;
        }
        const rawTimeout = body.timeoutMs;
        const timeoutMs =
          typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout >= 100
            ? Math.min(Math.floor(rawTimeout), 30_000)
            : 10_000;
        const params =
          body.params && typeof body.params === 'object' && !Array.isArray(body.params)
            ? (body.params as Record<string, unknown>)
            : {};
        try {
          const debuggerUrl = await getDebuggerUrl(session.cdpPort);
          const result = await sendCdpCommand(debuggerUrl, body.method, params, timeoutMs);
          sendJson(res, 200, { result });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          logger.warn('CDP execute failed', { sessionId, method: body.method, err });
          sendJson(res, 503, { error: `CDP execute failed: ${message}` });
        }
        return;
      }

      // GET /api/sessions/:id/a11y — token-efficient accessibility tree
      if (subpath === '/a11y' && req.method === 'GET') {
        const session = sessionManager.getSession(sessionId);
        if (!session) {
          sendJson(res, 404, { error: `Session ${sessionId} not found` });
          return;
        }
        if (session.status !== 'ready' && session.status !== 'active') {
          sendJson(res, 503, {
            error: `Session ${sessionId} is not ready (status: ${session.status})`,
          });
          return;
        }
        try {
          const debuggerUrl = await getDebuggerUrl(session.cdpPort);
          const axRes = (await sendCdpCommand(debuggerUrl, 'Accessibility.getFullAXTree', {})) as {
            nodes?: RawAXNode[];
          };
          const formatted = formatAccessibilityTree(axRes.nodes ?? []);
          if (parsed.searchParams.get('format') === 'text') {
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(formatted.text);
            return;
          }
          sendJson(res, 200, {
            sessionId: session.id,
            url: session.url,
            title: session.title,
            nodeCount: formatted.nodes.length,
            text: formatted.text,
            nodes: formatted.nodes,
          });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          logger.warn('Accessibility tree fetch failed', { sessionId, err });
          sendJson(res, 503, { error: `Accessibility tree failed: ${message}` });
        }
        return;
      }

      // GET /api/sessions/:id/har — download HAR 1.2 network archive
      if (subpath === '/har' && req.method === 'GET') {
        const session = sessionManager.getSession(sessionId);
        if (!session) {
          sendJson(res, 404, { error: `Session ${sessionId} not found` });
          return;
        }
        if (!session.harRecorder) {
          sendJson(res, 400, { error: `HAR recording is disabled for session ${sessionId}` });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Disposition': `attachment; filename="session-${sessionId}.har"`,
        });
        res.end(JSON.stringify(session.harRecorder.toHar(), null, 2));
        return;
      }

      // GET /api/sessions/:id/recording — return captured screencast frames
      if (subpath === '/recording' && req.method === 'GET') {
        const session = sessionManager.getSession(sessionId);
        if (!session) {
          sendJson(res, 404, { error: `Session ${sessionId} not found` });
          return;
        }
        const frames = session.recordedFrames ?? [];
        sendJson(res, 200, {
          sessionId: session.id,
          recording: Boolean(session.record),
          frameCount: frames.length,
          frames,
        });
        return;
      }

      // GET /api/sessions/:id
      if (!subpath && req.method === 'GET') {
        const summary = sessionManager.getSessionSummary(sessionId);
        if (summary) {
          sendJson(res, 200, summary);
        } else {
          sendJson(res, 404, { error: `Session ${sessionId} not found` });
        }
        return;
      }

      // DELETE /api/sessions/:id
      if (!subpath && req.method === 'DELETE') {
        const success = await sessionManager.closeSession(sessionId);
        if (success) {
          sendJson(res, 200, { message: `Session ${sessionId} closed` });
        } else {
          sendJson(res, 404, { error: `Session ${sessionId} not found` });
        }
        return;
      }
    }

    if (pathname === '/api/profiles' && req.method === 'GET') {
      const profiles = await sessionManager.listProfiles();
      sendJson(res, 200, profiles);
      return;
    }

    if (pathname.startsWith('/api/profiles/') && req.method === 'DELETE') {
      const profileId = pathname.slice('/api/profiles/'.length).split('/')[0];
      if (!profileId) {
        sendJson(res, 400, { error: 'Missing profile ID' });
        return;
      }
      try {
        const deleted = await sessionManager.deleteProfile(profileId);
        if (deleted) {
          sendJson(res, 200, { message: `Profile ${profileId} deleted` });
        } else {
          sendJson(res, 404, { error: `Profile ${profileId} not found` });
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof InvalidSessionIdError) {
          sendJson(res, 400, { error: message });
        } else if (err instanceof ProfileInUseError) {
          sendJson(res, 409, { error: message });
        } else {
          sendJson(res, 500, { error: message });
        }
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (req, socket, head) => {
    const parsed = parseRequestUrl(req.url);
    const pathname = parsed.pathname || '';

    if (hasAuthConfigured(config)) {
      const queryKey = parsed.searchParams.get('token') || parsed.searchParams.get('apiKey');
      const token = extractBearerToken(req.headers, queryKey);
      const identity = authenticateToken(token, config);
      if (!identity) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    if (pathname === '/dashboard/ws') {
      wss.handleUpgrade(req, socket, head, (clientWs) => {
        sessionManager.registerDashboardSubscriber(clientWs);
      });
      return;
    }

    if (pathname === '/connect' || pathname === '/v1/connect' || pathname.startsWith('/connect/')) {
      const options = parseSessionOptionsFromWs(pathname, parsed, req.headers);

      wss.handleUpgrade(req, socket, head, async (clientWs) => {
        try {
          await sessionManager.attachClient(options, clientWs);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          const closeCode =
            err instanceof InvalidSessionIdError
              ? 4400
              : err instanceof ProfileInUseError
                ? 4409
                : err instanceof QueueFullError || err instanceof QueueTimeoutError
                  ? 1013
                  : 1011;
          logger.warn('Failed to attach WebSocket client to session', {
            sessionId: options.id,
            profileId: options.profileId,
            closeCode,
            err,
          });
          if (
            clientWs.readyState === clientWs.OPEN ||
            clientWs.readyState === clientWs.CONNECTING
          ) {
            clientWs.close(closeCode, message.slice(0, 120));
          }
        }
      });
      return;
    }

    socket.destroy();
  });

  return {
    server,
    sessionManager,
    logger,
    start: () =>
      new Promise<void>((resolve) => {
        server.listen(config.port, config.host, () => {
          const address = server.address() as AddressInfo | null;
          if (address && typeof address.port === 'number') {
            boundPort = address.port;
          }
          resolve();
        });
      }),
    stop: async () => {
      await sessionManager.shutdown();
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => {
        wss.close(() => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        });
      });
    },
  };
}
