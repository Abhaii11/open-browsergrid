# FAQ

### How does proxy authentication work without leaking credentials?
Chromium's `--proxy-server` CLI flag rejects inline `user:pass@` credentials. When you pass `http://user:pass@host:port`, OpenBrowserGrid strips the credentials before passing `--proxy-server=http://host:port` to Chromium, and automatically answers `Fetch.authRequired` challenges via CDP with your configured username and password.

### How do persistent profiles work across restarts?
Pass `profileId` (via `POST /api/sessions` or `?profileId=my-account` on WebSocket connect) and set `PROFILES_DIR` to a persistent volume (e.g. `/data/profiles` in Docker or Kubernetes PVC). Concurrent attachment to the same `profileId` is blocked with `409 Conflict` to avoid Chromium lock corruption.

### How does multi-tenant auth work?
You can combine:
- `API_KEY` for single-token setups
- `API_KEYS` JSON array for multiple keys with per-key `maxSessions` and `rateLimitPerMin`
- `JWT_SECRET` for stateless HS256 JWT tokens (`sub`, `maxSessions`, `rateLimitPerMin`, `exp`)

### Why does `/api/sessions/:id/har` return empty entries on an unused session?
`HarRecorder` listens to `Network.*` CDP events once a page target attaches through the WebSocket CDP proxy (`/connect`). Once a client navigates a page, requests and responses are captured in HAR 1.2 format.
