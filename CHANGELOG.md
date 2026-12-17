# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-17

### Added
- `POST /api/scrape` one-shot scrape endpoint (`a11y`, `html`, `text`, `screenshot`) with automatic temporary session cleanup
- `GET /api/sessions/:id/a11y` token-efficient accessibility tree endpoint (`src/a11y.ts`) and `a11y()` / `scrape()` on `@open-browsergrid/client`
- Interactive dashboard **Take Control** mode forwarding mouse clicks and keyboard input over `/dashboard/ws` to CDP
- Zero-dependency Python SDK (`packages/python-client/`, `open-browsergrid` package)
- Live dashboard demo GIF (`assets/demo.gif`) embedded in `README.md`

### Changed
- Publish multi-arch GHCR Docker images weekly (`0 3 * * 0`) and on `v*` release tags instead of every `main` merge (`docker.yml`)

## [0.2.1] - 2026-12-03

### Fixed
- Align `0.2.1` release tag with `package.json`, Helm chart, OpenAPI spec, and `cross-spawn` advisory fix (`GHSA-ghv9-86vm-4v8m`)

## [0.2.0] - 2026-12-03

### Added
- Documentation site under `docs/` (`getting-started.md`, `configuration.md`, `api-reference.md`, `deployment.md`, `integrations.md`, `faq.md`), launch kit (`docs/launch/`), and Puppeteer / Crawl4AI / Stagehand examples in `examples/`
- Per-session HTTP/SOCKS5 proxy configuration and rotating `ProxyPool` (`round-robin` / `random`) with upstream CDP `Fetch.authRequired` credential handling
- `GET /api/sessions/:id/har` HAR 1.2 network traffic export via CDP `Network.*` interception (`src/har.ts`)
- `GET /api/sessions/:id/recording` screencast frame recording (`record`, `AUTO_RECORD`)
- Multi-tenant `API_KEYS` with per-key session limits, HS256 JWT verification (`JWT_SECRET`), and token-bucket rate limiting (`src/auth.ts`)
- Prometheus `/metrics` endpoint (`src/metrics.ts`), `/ready` Kubernetes readiness probe, Helm chart (`deploy/helm/`), raw Kubernetes manifests (`deploy/k8s/`), and Grafana dashboard (`deploy/grafana/dashboard.json`)
- `GET /api/sessions/:id/screenshot`, `POST /api/sessions/:id/execute`, `GET /openapi.json` OpenAPI 3.1 spec, CLI subcommands (`status`, `screenshot`, `logs`), dashboard light/dark toggle & mobile responsive layout, and `@open-browsergrid/client` SDK (`packages/client/`)
- OpenSSF Scorecard GitHub Action workflow (`scorecard.yml`), CodeQL SAST workflow (`codeql.yml`), and Dependabot automation (`dependabot.yml`) for `npm`, `github-actions`, and `docker`
- Immutable SHA pinning for all GitHub Actions workflows and multi-arch `Dockerfile` base image digest, plus OpenSSF Scorecard and CodeQL badges in `README.md`
- Advanced stealth profile engine (`resolveStealthProfile`, `buildStealthScript`) with per-session WebGL vendor/renderer spoofing, seeded Canvas LSB & AudioContext fingerprint jitter, Client Hints/User-Agent CDP override, and timezone/locale consistency
- Persistent browser profiles (`profileId`, `PROFILES_DIR`, `--profiles-dir`) with conflict protection (`409 Conflict`) and `/api/profiles` management endpoints
- Structured logger (`src/logger.ts`) with JSON/pretty formatting and `LOG_LEVEL` support
- Shared configuration resolver (`src/config.ts`) and expanded CLI flags (`--queue-timeout`, `--max-queue`, `--max-memory-mb`, `--log-level`, `--log-format`)
- Concurrent slot reservation, FIFO session queuing (`QUEUE_TIMEOUT_MS`, `MAX_QUEUE_SIZE`), and named session re-attachment
- Automatic crash recovery on unexpected Chromium exits and memory RSS watchdog (`MAX_SESSION_MEMORY_MB`)
- WebSocket ping/pong heartbeat and early CDP client frame buffering during browser startup
- Session metadata tags (`metadata`, `tag_*` / `meta_*` query params) and `GET /api/sessions/:id` endpoint
- Expanded unit and integration test suites under `tests/unit/` and `tests/integration/`
- Community documentation (`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`)
- Structured GitHub issue templates and PR checklist template
- GitHub Actions CI pipeline (lint, format check, typecheck, build, test, Docker verification)
- Automated Docker GHCR publish and npm release workflows
- ESLint + Prettier + Husky pre-commit tooling

### Fixed
- Align package metadata and documentation with MIT `LICENSE`
- Fix ESM module configuration (`"type": "module"`) for NodeNext compilation and native tests
- Fix dashboard snippet tab initialization and escape rendered session HTML
- Fix Dockerfile `npm ci --omit=dev` failing on `prepare` husky hook by passing `--ignore-scripts` and upgrading base image to Debian Bookworm
- Fix test runner discovery compatibility on Node.js 20 LTS via `scripts/run-tests.mjs`

## [0.1.0] - 2026-11-26

### Added
- Initial release of OpenBrowserGrid
- Isolated Chromium launcher and session manager with idle reaping
- Bidirectional CDP WebSocket proxy compatible with Playwright, Puppeteer, and `browser-use`
- Built-in stealth anti-detection flags and runtime script injection
- Live dark-mode web dashboard with real-time screencast viewer
- Dockerfile and Docker Compose configuration
