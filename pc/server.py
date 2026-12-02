#!/usr/bin/env python3
"""ZilerCode PC 1.0.0 — локальный сервер веб-интерфейса (PyInstaller-friendly)."""
import functools
import http.server
import os
import socket
import sys
import webbrowser
from pathlib import Path


def base_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent


ROOT = base_dir()
WEB = ROOT / "www"
HOST = "127.0.0.1"
DEFAULT_PORT = 8795


def pick_port(start=DEFAULT_PORT, tries=20):
    for port in range(start, start + tries):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind((HOST, port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"Не нашёл свободный порт рядом с {start}")


def main():
    if not WEB.exists():
        print(f"[ZilerCode PC] Не найдена папка: {WEB}", file=sys.stderr)
        input("Нажми Enter для выхода...")
        sys.exit(1)
    port = pick_port()
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WEB))
    httpd = http.server.ThreadingHTTPServer((HOST, port), handler)
    url = f"http://{HOST}:{port}/"
    print(f"[ZilerCode PC] Запущено: {url}")
    print("[ZilerCode PC] Закрой это окно, чтобы остановить сервер.")
    try:
        webbrowser.open(url)
    except Exception:
        pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        print("[ZilerCode PC] Остановлено.")


if __name__ == "__main__":
    main()
