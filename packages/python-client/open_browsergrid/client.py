"""Zero-dependency Python client for the OpenBrowserGrid REST API."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Optional


class BrowserGridError(Exception):
    """Raised when the OpenBrowserGrid API returns an error or network request fails."""

    def __init__(self, message: str, status_code: int = 0, response_body: str = "") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.response_body = response_body


class BrowserGridClient:
    """Synchronous REST client for OpenBrowserGrid."""

    def __init__(
        self,
        base_url: str = "http://localhost:3000",
        api_key: Optional[str] = None,
        timeout: float = 15.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout

    def _headers(self, json_body: bool = True) -> dict[str, str]:
        headers: dict[str, str] = {}
        if json_body:
            headers["Content-Type"] = "application/json"
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    def _request_raw(
        self, method: str, path: str, body: Optional[dict[str, Any]] = None
    ) -> bytes:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            f"{self.base_url}{path}",
            data=data,
            headers=self._headers(json_body=body is not None),
            method=method,
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            msg = err_body
            try:
                msg = json.loads(err_body).get("error") or err_body
            except Exception:
                pass
            raise BrowserGridError(f"HTTP {exc.code}: {msg}", exc.code, err_body) from exc
        except urllib.error.URLError as exc:
            raise BrowserGridError(f"Network error: {exc.reason}", 0, "") from exc

    def _request_json(
        self, method: str, path: str, body: Optional[dict[str, Any]] = None
    ) -> Any:
        raw = self._request_raw(method, path, body)
        if not raw:
            return None
        return json.loads(raw.decode("utf-8"))

    def health(self) -> dict[str, Any]:
        return self._request_json("GET", "/health")

    def list_sessions(self) -> list[dict[str, Any]]:
        return self._request_json("GET", "/api/sessions")

    def create_session(self, **options: Any) -> dict[str, Any]:
        return self._request_json("POST", "/api/sessions", options)

    def get_session(self, session_id: str) -> dict[str, Any]:
        return self._request_json("GET", f"/api/sessions/{urllib.parse.quote(session_id)}")

    def close_session(self, session_id: str) -> dict[str, Any]:
        return self._request_json("DELETE", f"/api/sessions/{urllib.parse.quote(session_id)}")

    def screenshot(self, session_id: str) -> bytes:
        return self._request_raw(
            "GET", f"/api/sessions/{urllib.parse.quote(session_id)}/screenshot"
        )

    def execute(
        self,
        session_id: str,
        method: str,
        params: Optional[dict[str, Any]] = None,
        timeout_ms: Optional[int] = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"method": method, "params": params or {}}
        if timeout_ms is not None:
            payload["timeoutMs"] = timeout_ms
        return self._request_json(
            "POST", f"/api/sessions/{urllib.parse.quote(session_id)}/execute", payload
        )

    def a11y(self, session_id: str) -> dict[str, Any]:
        return self._request_json("GET", f"/api/sessions/{urllib.parse.quote(session_id)}/a11y")

    def scrape(
        self,
        url: str,
        format: str = "a11y",
        wait_ms: Optional[int] = None,
        **options: Any,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"url": url, "format": format, **options}
        if wait_ms is not None:
            payload["waitMs"] = wait_ms
        return self._request_json("POST", "/api/scrape", payload)

    def har(self, session_id: str) -> dict[str, Any]:
        return self._request_json("GET", f"/api/sessions/{urllib.parse.quote(session_id)}/har")

    def recording(self, session_id: str) -> dict[str, Any]:
        return self._request_json(
            "GET", f"/api/sessions/{urllib.parse.quote(session_id)}/recording"
        )

    def list_profiles(self) -> list[dict[str, Any]]:
        return self._request_json("GET", "/api/profiles")

    def delete_profile(self, profile_id: str) -> dict[str, Any]:
        return self._request_json("DELETE", f"/api/profiles/{urllib.parse.quote(profile_id)}")

    def wait_for_ready(
        self, session_id: str, timeout: float = 30.0, interval: float = 0.5
    ) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            summary = self.get_session(session_id)
            status = summary.get("status")
            if status in ("ready", "active"):
                return summary
            if status in ("closing", "closed"):
                raise BrowserGridError(f"Session {session_id} closed unexpectedly")
            time.sleep(interval)
        raise BrowserGridError(f"Session {session_id} did not become ready within {timeout}s")
