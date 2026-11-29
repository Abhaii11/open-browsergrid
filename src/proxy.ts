import type { ProxyConfig, ProxyRotationMode } from './types.js';

/**
 * Parses a proxy URL string (including optional embedded credentials like
 * `http://user:pass@proxy.example:8080` or `socks5://127.0.0.1:1080`) or a
 * ProxyConfig object into a normalized ProxyConfig whose `server` is safe to
 * pass to Chromium's `--proxy-server` flag (credentials stripped).
 */
export function normalizeProxyConfig(input: string | ProxyConfig): ProxyConfig {
  const rawServer = typeof input === 'string' ? input.trim() : input.server.trim();
  if (!rawServer) {
    throw new Error('Proxy server URL must be non-empty');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawServer.includes('://') ? rawServer : `http://${rawServer}`);
  } catch {
    throw new Error(`Invalid proxy URL: "${rawServer}"`);
  }

  const allowedProtocols = new Set(['http:', 'https:', 'socks4:', 'socks5:']);
  if (!allowedProtocols.has(parsed.protocol)) {
    throw new Error(
      `Unsupported proxy protocol "${parsed.protocol}" (use http, https, socks4, or socks5)`
    );
  }

  const username =
    (typeof input === 'object' ? input.username : undefined) ??
    (parsed.username ? decodeURIComponent(parsed.username) : undefined);
  const password =
    (typeof input === 'object' ? input.password : undefined) ??
    (parsed.password ? decodeURIComponent(parsed.password) : undefined);
  const bypass = typeof input === 'object' ? input.bypass : undefined;

  // Strip embedded credentials for Chromium --proxy-server
  const cleanServer = `${parsed.protocol}//${parsed.host}`;

  return {
    server: cleanServer,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    ...(bypass ? { bypass } : {}),
  };
}

export class ProxyPool {
  private readonly proxies: ProxyConfig[];
  private readonly mode: ProxyRotationMode;
  private index = 0;

  constructor(pool: Array<string | ProxyConfig> = [], mode: ProxyRotationMode = 'round-robin') {
    this.proxies = pool.map((entry) => normalizeProxyConfig(entry));
    this.mode = mode;
  }

  public size(): number {
    return this.proxies.length;
  }

  public next(): ProxyConfig | undefined {
    if (this.proxies.length === 0) return undefined;
    if (this.mode === 'random') {
      return this.proxies[Math.floor(Math.random() * this.proxies.length)];
    }
    const chosen = this.proxies[this.index % this.proxies.length];
    this.index = (this.index + 1) % this.proxies.length;
    return chosen;
  }
}
