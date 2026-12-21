"""Example: using the OpenBrowserGrid Python SDK for scrape() and a11y().

Install the local zero-dependency client first:
    pip install -e packages/python-client

Start the OpenBrowserGrid server (default: http://localhost:3000), then run:
    python examples/python-sdk-demo.py

Optional environment variables:
    BROWSERGRID_URL      Server base URL (default: http://localhost:3000)
    BROWSERGRID_API_KEY  Bearer token if the server requires authentication
    TARGET_URL           Page to scrape and inspect (default: https://example.com)
"""

from __future__ import annotations

import json
import os

from open_browsergrid import BrowserGridClient, BrowserGridError


def main() -> None:
    base_url = os.environ.get("BROWSERGRID_URL", "http://localhost:3000")
    api_key = os.environ.get("BROWSERGRID_API_KEY")
    target_url = os.environ.get("TARGET_URL", "https://example.com")

    client = BrowserGridClient(base_url=base_url, api_key=api_key)

    # 1. Verify the server is reachable.
    print("Health:", json.dumps(client.health(), indent=2))

    # 2. One-shot scrape() (no manual session lifecycle needed).
    scraped = client.scrape(target_url, format="a11y")
    print("\nscrape() result:")
    print(json.dumps(scraped, indent=2)[:1200])

    # 3. Managed session to inspect the accessibility tree with a11y().
    session = client.create_session()
    session_id = session["id"]
    try:
        client.wait_for_ready(session_id)
        client.execute(session_id, "Page.navigate", {"url": target_url})
        tree = client.a11y(session_id)
        print(f"\na11y() snapshot for session {session_id}:")
        print(json.dumps(tree, indent=2)[:1200])
    finally:
        client.close_session(session_id)


if __name__ == "__main__":
    try:
        main()
    except BrowserGridError as exc:
        raise SystemExit(f"BrowserGrid error ({exc.status_code}): {exc}") from exc
