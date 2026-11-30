# Why We Built OpenBrowserGrid — The Free Alternative to Browserbase

Running headless Chromium for AI agents and browser automation in production looks simple until you hit real-world scale:

1. **Hosted browser clouds add up fast** ($49–$300+/month plus per-hour session billing).
2. **Orphaned Chromium processes** leak gigabytes of RAM when scripts crash or disconnect.
3. **Stock headless Chrome** gets flagged immediately (`navigator.webdriver`, missing Client Hints, blank WebGL vendor).
4. **Zero observability** when an agent stalls mid-task on a remote server.

We built **[OpenBrowserGrid](https://github.com/Abhaii11/open-browsergrid)** to give developers a single, self-hosted MIT-licensed alternative that runs on any Docker host, VPS, or Kubernetes cluster.

## What You Get Out of the Box

- **One-Command Docker & Kubernetes**: Run locally with `docker run -p 3000:3000 --shm-size=2gb ghcr.io/abhaii11/open-browsergrid:latest`, or deploy with the included Helm chart (`deploy/helm/open-browsergrid/`) and HPA.
- **Drop-In CDP Proxy**: Point Playwright `connectOverCDP()`, Puppeteer, `browser-use`, Stagehand, or `crawl4ai` at `ws://localhost:3000/connect`.
- **Live Screencast Dashboard**: Watch sessions live in light or dark mode, inspect metadata tags, and capture screenshots on demand.
- **Stealth Profiles & Persistent Profiles**: Per-session WebGL, Canvas, AudioContext, Client Hints, and timezone/locale consistency, plus `profileId` volume persistence with lock-conflict protection.
- **Enterprise Controls**: Proxy pool rotation (`PROXY_POOL`) with upstream `Fetch.authRequired` handling, HAR 1.2 export (`/api/sessions/:id/har`), multi-tenant `API_KEYS` + HS256 JWT auth, token-bucket rate limiting, and Prometheus `/metrics` + Grafana dashboard.

## Try It in 30 Seconds

```bash
docker run -d --name open-browsergrid -p 3000:3000 --shm-size=2gb ghcr.io/abhaii11/open-browsergrid:latest
```

Star or contribute on GitHub: https://github.com/Abhaii11/open-browsergrid
