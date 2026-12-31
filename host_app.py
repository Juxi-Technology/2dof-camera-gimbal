#!/usr/bin/env python3
"""Local host app for the 2-DOF camera gimbal.

Serves web/ over HTTP and bridges the page's /api/* calls to the serial gimbal
through pyserial, so the same page runs locally in any browser without Web Serial.

Run: python host_app.py [--port 8765] [--no-browser]
"""
import argparse
import json
import os
import sys
import threading
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ROOT, "web")
sys.path.insert(0, os.path.join(ROOT, "src"))

try:
    from sc_servo import SCServo
    from serial.tools import list_ports
except ImportError as exc:
    print("[ERROR] Missing Python packages:", exc)
    print("Run setup_env.bat first (creates .venv and installs requirements.txt).")
    sys.exit(1)


class GimbalBridge:
    """Thread-safe wrapper around one SCServo connection."""

    def __init__(self):
        self.lock = threading.Lock()
        self.servo = None

    def open(self, port):
        with self.lock:
            self._close_locked()
            servo = SCServo(port)
            if not servo.connect():
                raise RuntimeError("cannot open " + str(port))
            self.servo = servo

    def close(self):
        with self.lock:
            self._close_locked()

    def _close_locked(self):
        if self.servo is not None:
            try:
                self.servo.disconnect()
            except Exception:
                pass
            self.servo = None

    def write(self, servo_id, reg, values):
        with self.lock:
            if self.servo is None:
                raise RuntimeError("gimbal not connected")
            self.servo.write_data(servo_id, reg, values)

    def read(self, servo_id, reg, length):
        with self.lock:
            if self.servo is None:
                raise RuntimeError("gimbal not connected")
            resp = self.servo.read_data(servo_id, reg, length)
            if resp and len(resp.get("data", [])) >= 1:
                return resp["data"][1:]
            return None


BRIDGE = GimbalBridge()


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, obj, status=200):
        payload = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == "/api/health":
            return self._json({"ok": True})
        if self.path == "/api/ports":
            return self._json({"ports": _list_ports()})
        return super().do_GET()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            return self._json({"ok": False, "error": "invalid JSON"}, 400)
        try:
            if self.path == "/api/open":
                BRIDGE.open(body["port"])
                return self._json({"ok": True})
            if self.path == "/api/close":
                BRIDGE.close()
                return self._json({"ok": True})
            if self.path == "/api/write":
                BRIDGE.write(int(body["id"]), int(body["reg"]), [int(v) for v in body["values"]])
                return self._json({"ok": True})
            if self.path == "/api/read":
                params = BRIDGE.read(int(body["id"]), int(body["reg"]), int(body["length"]))
                return self._json({"ok": True, "params": params})
        except Exception as exc:
            return self._json({"ok": False, "error": str(exc)}, 400)
        return self._json({"ok": False, "error": "unknown endpoint"}, 404)


def _list_ports():
    ports = []
    for info in list_ports.comports():
        likely = getattr(info, "vid", None) == 0x1A86  # CH340 / CH343
        label = info.device
        if info.description:
            label += " - " + info.description
        if likely:
            label += " ★"
        ports.append({
            "device": info.device,
            "description": info.description or "",
            "label": label,
            "likely": likely,
        })
    ports.sort(key=lambda p: (not p["likely"], p["device"]))
    return ports


def main():
    parser = argparse.ArgumentParser(description="2-DOF camera gimbal local host app")
    parser.add_argument("--port", "-p", type=int, default=8765, help="local HTTP port (default 8765)")
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser")
    args = parser.parse_args()

    handler = partial(Handler, directory=WEB_DIR)
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    except OSError:
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    url = f"http://127.0.0.1:{port}/"

    print("=" * 60)
    print("  2-DOF Camera Gimbal - Local Control App")
    print("=" * 60)
    print(f"  Open in browser: {url}")
    print("  Press Ctrl+C to stop.")
    print("=" * 60)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping...")
    finally:
        BRIDGE.close()
        server.server_close()


if __name__ == "__main__":
    main()
