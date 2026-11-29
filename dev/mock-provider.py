#!/usr/bin/env python3
"""Тестовый OpenAI-совместимый сервер для ZilerCode (без настоящей модели).

Запуск:  python3 dev/mock-provider.py
Затем в приложении: Настройки -> Провайдер -> Свой сервер,
Base URL: http://127.0.0.1:8081/v1, ключ любой, модель: mock-model
"""

import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REPLY = (
    "Привет! Это тестовый потоковый ответ от mock-провайдера. "
    "ZilerCode умеет подключаться к настоящим моделям — "
    "осталось вставить ключ в настройках."
)


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self._cors()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.rstrip("/").endswith("/models"):
            self._json({"data": [{"id": "mock-model"}]})
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        if not self.path.rstrip("/").endswith("/chat/completions"):
            self._json({"error": "not found"}, 404)
            return

        length = int(self.headers.get("Content-Length") or 0)
        try:
            json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            pass

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self._cors()
        self.end_headers()

        for i, word in enumerate(REPLY.split(" ")):
            chunk = {"choices": [{"delta": {"content": (" " if i else "") + word}}]}
            self.wfile.write(("data: " + json.dumps(chunk) + "\n\n").encode())
            self.wfile.flush()
            time.sleep(0.05)

        self.wfile.write(b"data: [DONE]\n\n")
        self.wfile.flush()

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    print("mock-провайдер: http://127.0.0.1:8081/v1")
    ThreadingHTTPServer(("0.0.0.0", 8081), Handler).serve_forever()
