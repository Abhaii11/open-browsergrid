# Integrations & Ecosystem

OpenBrowserGrid speaks standard Chrome DevTools Protocol (CDP), so any CDP-compatible agent framework or browser automation library works out of the box.

## Playwright (TypeScript / JavaScript)

```typescript
import { chromium } from 'playwright';

const browser = await chromium.connectOverCDP('ws://localhost:3000/connect');
const context = browser.contexts()[0] || (await browser.newContext());
const page = await context.newPage();
await page.goto('https://news.ycombinator.com');
await browser.close();
```

See [examples/playwright-demo.ts](../examples/playwright-demo.ts).

## Puppeteer

```javascript
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.connect({
  browserWSEndpoint: 'ws://localhost:3000/connect',
});
const page = await browser.newPage();
await page.goto('https://example.com');
await browser.close();
```

See [examples/puppeteer-demo.mjs](../examples/puppeteer-demo.mjs).

## `browser-use` (Python)

```python
from browser_use import Agent, Browser, BrowserConfig
from langchain_openai import ChatOpenAI

browser = Browser(config=BrowserConfig(cdp_url="ws://localhost:3000/connect"))
agent = Agent(task="Summarize Hacker News top stories", llm=ChatOpenAI(model="gpt-4o"), browser=browser)
await agent.run()
```

See [examples/browser-use-demo.py](../examples/browser-use-demo.py).

## `crawl4ai` (Python)

```python
from crawl4ai import AsyncWebCrawler, BrowserConfig

browser_cfg = BrowserConfig(cdp_url="ws://localhost:3000/connect")
async with AsyncWebCrawler(config=browser_cfg) as crawler:
    result = await crawler.arun(url="https://example.com")
    print(result.markdown[:500])
```

See [examples/crawl4ai-demo.py](../examples/crawl4ai-demo.py).

## Stagehand (TypeScript)

```typescript
import { Stagehand } from '@browserbasehq/stagehand';

// Point Stagehand at your local OpenBrowserGrid CDP endpoint
const stagehand = new Stagehand({
  env: 'LOCAL',
  localBrowserLaunchOptions: { cdpUrl: 'ws://localhost:3000/connect' },
});
await stagehand.init();
```

See [examples/stagehand-demo.ts](../examples/stagehand-demo.ts).

## LangChain / CrewAI

Both LangChain and CrewAI browser tools accept a Playwright or `browser-use` browser instance connected to `ws://localhost:3000/connect?preset=macos&tag_agent=crewai`.
