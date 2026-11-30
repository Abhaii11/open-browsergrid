# API Reference

OpenBrowserGrid exposes an OpenAPI 3.1 specification at `GET /openapi.json`.

## Health, Probes & Metrics

| Method | Path | Description |
|:---|:---|:---|
| `GET` | `/health` | Health check and pool telemetry (`activeSessions`, `launchingSessions`, `queuedRequests`, `maxSessions`, `uptime`) |
| `GET` | `/ready` | Kubernetes readiness probe (`200` when ready, `503` during shutdown) |
| `GET` | `/metrics` | Prometheus text exposition metrics (`v0.0.4`) |
| `GET` | `/openapi.json` | Machine-readable OpenAPI 3.1 JSON specification |

## Sessions & Profiles

All `/api/*` endpoints accept `Authorization: Bearer <token>` or `x-api-key: <token>` when authentication is enabled.

| Method | Path | Description |
|:---|:---|:---|
| `GET` | `/api/sessions` | List active sessions |
| `POST` | `/api/sessions` | Create a session (`id`, `profileId`, `timeoutMs`, `metadata`, `stealth`, `proxy`, `record`, `recordHar`) |
| `GET` | `/api/sessions/:id` | Get session summary |
| `DELETE` | `/api/sessions/:id` | Close and terminate a session |
| `GET` | `/api/sessions/:id/screenshot` | Capture PNG screenshot (`image/png`) via CDP |
| `POST` | `/api/sessions/:id/execute` | Execute a CDP command (`{ method, params, timeoutMs }`) |
| `GET` | `/api/sessions/:id/har` | Download HAR 1.2 JSON archive of recorded network requests |
| `GET` | `/api/sessions/:id/recording` | Get captured screencast frames (`{ sessionId, recording, frameCount, frames }`) |
| `GET` | `/api/profiles` | List persistent browser profiles |
| `DELETE` | `/api/profiles/:id` | Delete a persistent browser profile (`409` if attached) |

## WebSocket CDP Proxy

Connect Playwright, Puppeteer, or `browser-use` directly to:

- `ws://<host>:<port>/connect` (ephemeral session)
- `ws://<host>:<port>/connect/<sessionId>` (named / re-attachable session)

Optional query parameters: `profileId`, `preset` (`auto|macos|windows|linux`), `locale`, `timezone`, `userAgent`, `timeoutMs`, `tag_<key>=<value>`, `token=<apiKeyOrJwt>`.
