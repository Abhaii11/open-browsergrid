"""
Crawl4AI integration example for OpenBrowserGrid.
Requires: pip install crawl4ai
Run: python3 examples/crawl4ai-demo.py
"""

import asyncio
import os
from crawl4ai import AsyncWebCrawler, BrowserConfig


async def main():
    cdp_url = os.environ.get("BROWSERGRID_WS", "ws://localhost:3000/connect")
    browser_cfg = BrowserConfig(cdp_url=cdp_url)

    async with AsyncWebCrawler(config=browser_cfg) as crawler:
        result = await crawler.arun(url="https://example.com")
        print("Status:", result.status_code)
        print("Preview:\n", result.markdown[:400])


if __name__ == "__main__":
    asyncio.run(main())
