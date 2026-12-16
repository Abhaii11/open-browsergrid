# open-browsergrid (Python SDK)

Zero-dependency Python client for the [OpenBrowserGrid](https://github.com/Abhaii11/open-browsergrid) REST API.

## Install

```bash
pip install open-browsergrid
```

## Quickstart

```python
from open_browsergrid import BrowserGridClient

grid = BrowserGridClient("http://localhost:3000")

# One-shot scrape into a token-efficient accessibility tree
result = grid.scrape("https://example.com", format="a11y")
print(result["data"]["text"])

# Or manage full sessions for browser-use / Playwright
session = grid.create_session(metadata={"agent": "researcher"})
print("CDP endpoint:", session["wsEndpoint"])
png = grid.screenshot(session["id"])
grid.close_session(session["id"])
```
