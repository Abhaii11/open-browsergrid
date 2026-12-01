# Getting Started

## 1. Run with Docker

```bash
docker run -d \
  --name open-browsergrid \
  -p 3000:3000 \
  --shm-size=2gb \
  ghcr.io/abhaii11/open-browsergrid:latest
```

Open `http://localhost:3000` to view the live dashboard, or `http://localhost:3000/openapi.json` for the OpenAPI 3.1 spec.

## 2. Run Locally (Node.js >= 20)

```bash
git clone https://github.com/Abhaii11/open-browsergrid.git
cd open-browsergrid
npm install
npm run build
npm start
```

## 3. CLI Subcommands

```bash
# List active sessions in a formatted table
browsergrid status --url http://localhost:3000

# Capture a PNG screenshot from a running session
browsergrid screenshot <session-id> --output page.png

# Stream live browser console logs
browsergrid logs <session-id>
```

## 4. TypeScript SDK (`@open-browsergrid/client`)

```typescript
import { BrowserGridClient } from '@open-browsergrid/client';
import { chromium } from 'playwright';

const grid = new BrowserGridClient('http://localhost:3000');
const session = await grid.createSession({ metadata: { task: 'quickstart' } });

const browser = await chromium.connectOverCDP(session.wsEndpoint);
const page = browser.contexts()[0].pages()[0];
await page.goto('https://example.com');

const png = await grid.screenshot(session.id);
await grid.closeSession(session.id);
```
