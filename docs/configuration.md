# Configuration

All options can be configured via environment variables or CLI flags when starting `browsergrid`.

## Core & Pool Settings

| Environment Variable | CLI Flag | Default | Description |
|:---|:---|:---|:---|
| `PORT` | `-p, --port` | `3000` | HTTP, dashboard, and WebSocket server port |
| `HOST` | `-h, --host` | `0.0.0.0` | Interface to bind |
| `MAX_SESSIONS` | `--max-sessions` | `10` | Maximum concurrent browser sessions |
| `SESSION_TIMEOUT_MS` | — | `300000` | Idle session timeout in ms |
| `QUEUE_TIMEOUT_MS` | `--queue-timeout` | `15000` | Wait timeout when pool is full (`0` disables queue) |
| `MAX_QUEUE_SIZE` | `--max-queue` | `25` | Max waiting requests when at `MAX_SESSIONS` |
| `MAX_SESSION_MEMORY_MB` | `--max-memory-mb` | `0` | Kill sessions exceeding RSS limit in MB (`0` disables) |
| `HEARTBEAT_INTERVAL_MS` | — | `15000` | WebSocket ping/pong interval (`0` disables) |
| `WATCHDOG_INTERVAL_MS` | — | `10000` | Watchdog reap interval in ms |
| `PROFILES_DIR` | `--profiles-dir` | `tmpdir` | Persistent browser profile storage directory |
| `CHROME_PATH` | — | Auto | Custom Chromium / Google Chrome executable path |
| `HEADLESS` | `--headful` | `true` | Run Chromium headless (`--headful` disables) |
| `STEALTH` | `--no-stealth` | `true` | Enable stealth flags & per-session fingerprint patches |
| `LOG_LEVEL` | `--log-level` | `info` | `debug` \| `info` \| `warn` \| `error` \| `silent` |
| `LOG_FORMAT` | `--log-format` | `pretty` / `json` | Log format (`json` defaults when `NODE_ENV=production`) |

## Enterprise Security, Proxies & Recording

| Environment Variable | Default | Description |
|:---|:---|:---|
| `API_KEY` | *(None)* | Single Bearer / `x-api-key` token |
| `API_KEYS` | `[]` | JSON array of `{ key, name?, maxSessions?, rateLimitPerMin? }` |
| `JWT_SECRET` | *(None)* | HS256 secret for verifying JWTs (`sub`, `maxSessions`, `rateLimitPerMin`, `exp`, `nbf`) |
| `RATE_LIMIT_PER_MIN` | `0` | Default token-bucket rate limit per tenant/minute (`0` disables) |
| `PROXY_POOL` | `[]` | Comma-separated proxy URLs (supports `http://user:pass@host:port`, `socks5://host:port`) |
| `PROXY_ROTATION` | `round-robin` | `round-robin` or `random` |
| `AUTO_RECORD` | `false` | Capture screencast frames automatically for all sessions |
| `RECORD_HAR` | `true` | Capture `Network.*` CDP events for `/api/sessions/:id/har` |
