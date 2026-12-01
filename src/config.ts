import * as os from 'node:os';
import * as path from 'node:path';
import process from 'node:process';
import { resolveLogFormat, resolveLogLevel } from './logger.js';
import type { ApiKeyConfig, GridConfig, ProxyRotationMode, ResolvedGridConfig } from './types.js';

function parseIntWithDefault(raw: string | undefined, fallback: number, min: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < min) return fallback;
  return parsed;
}

function parseApiKeysEnv(raw: string | undefined): ApiKeyConfig[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ApiKeyConfig =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.key === 'string' &&
        item.key.length > 0
    );
  } catch {
    return [];
  }
}

function parseProxyPoolEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseProxyRotation(raw: string | undefined): ProxyRotationMode {
  return raw === 'random' ? 'random' : 'round-robin';
}

export function resolveGridConfig(userConfig: Partial<GridConfig> = {}): ResolvedGridConfig {
  const defaultProfilesDir = path.join(
    userConfig.userDataDirBase || process.env.USER_DATA_DIR_BASE || os.tmpdir(),
    'browsergrid-profiles'
  );

  return {
    port: userConfig.port ?? parseIntWithDefault(process.env.PORT, 3000, 0),
    host: userConfig.host ?? (process.env.HOST || '0.0.0.0'),
    maxSessions: userConfig.maxSessions ?? parseIntWithDefault(process.env.MAX_SESSIONS, 10, 1),
    sessionTimeoutMs:
      userConfig.sessionTimeoutMs ??
      parseIntWithDefault(process.env.SESSION_TIMEOUT_MS, 300000, 1000),
    apiKey: userConfig.apiKey ?? process.env.API_KEY,
    apiKeys: userConfig.apiKeys ?? parseApiKeysEnv(process.env.API_KEYS),
    jwtSecret: userConfig.jwtSecret ?? process.env.JWT_SECRET,
    rateLimitPerMin:
      userConfig.rateLimitPerMin ?? parseIntWithDefault(process.env.RATE_LIMIT_PER_MIN, 0, 0),
    headless: userConfig.headless ?? process.env.HEADLESS !== 'false',
    stealth: userConfig.stealth ?? process.env.STEALTH !== 'false',
    userDataDirBase: userConfig.userDataDirBase ?? process.env.USER_DATA_DIR_BASE,
    profilesDir: userConfig.profilesDir ?? process.env.PROFILES_DIR ?? defaultProfilesDir,
    executablePath: userConfig.executablePath ?? process.env.CHROME_PATH,
    queueTimeoutMs:
      userConfig.queueTimeoutMs ?? parseIntWithDefault(process.env.QUEUE_TIMEOUT_MS, 15000, 0),
    maxQueueSize: userConfig.maxQueueSize ?? parseIntWithDefault(process.env.MAX_QUEUE_SIZE, 25, 0),
    maxSessionMemoryMb:
      userConfig.maxSessionMemoryMb ?? parseIntWithDefault(process.env.MAX_SESSION_MEMORY_MB, 0, 0),
    heartbeatIntervalMs:
      userConfig.heartbeatIntervalMs ??
      parseIntWithDefault(process.env.HEARTBEAT_INTERVAL_MS, 15000, 0),
    watchdogIntervalMs:
      userConfig.watchdogIntervalMs ??
      parseIntWithDefault(process.env.WATCHDOG_INTERVAL_MS, 10000, 500),
    logLevel: userConfig.logLevel ?? resolveLogLevel(),
    logFormat: userConfig.logFormat ?? resolveLogFormat(),
    proxyPool: userConfig.proxyPool ?? parseProxyPoolEnv(process.env.PROXY_POOL),
    proxyRotation: userConfig.proxyRotation ?? parseProxyRotation(process.env.PROXY_ROTATION),
    autoRecord: userConfig.autoRecord ?? process.env.AUTO_RECORD === 'true',
    recordHar: userConfig.recordHar ?? process.env.RECORD_HAR !== 'false',
  };
}
