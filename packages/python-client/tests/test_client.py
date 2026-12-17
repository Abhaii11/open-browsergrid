import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from open_browsergrid import BrowserGridClient, BrowserGridError


class MockHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"status": "ok", "version": "0.2.1"}).encode())
            return
        if self.path == "/api/sessions/s1/a11y":
            if self.headers.get("Authorization") != "Bearer test-secret":
                self.send_response(401)
                self.end_headers()
                self.wfile.write(json.dumps({"error": "Unauthorized"}).encode())
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"nodeCount": 1, "text": '[1] heading "Hi"'}).encode())
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        if self.path == "/api/scrape":
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length).decode())
            self.send_response(200)
            self.end_headers()
            self.wfile.write(
                json.dumps({"url": payload["url"], "format": payload["format"], "data": {"text": "ok"}}).encode()
            )
            return
        self.send_response(404)
        self.end_headers()


class TestPythonClient(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), MockHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_health_scrape_and_auth_error(self):
        client = BrowserGridClient(f"http://127.0.0.1:{self.port}", api_key="test-secret")
        self.assertEqual(client.health()["status"], "ok")
        self.assertEqual(client.a11y("s1")["nodeCount"], 1)
        scraped = client.scrape("https://example.com", format="a11y")
        self.assertEqual(scraped["data"]["text"], "ok")

        bad_client = BrowserGridClient(f"http://127.0.0.1:{self.port}", api_key="wrong")
        with self.assertRaises(BrowserGridError) as ctx:
            bad_client.a11y("s1")
        self.assertEqual(ctx.exception.status_code, 401)


if __name__ == "__main__":
    unittest.main()
