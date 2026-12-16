#!/usr/bin/env python3
"""Local preview server for Mobile Cart PH. Development only — no caching
strategy worth shipping, no security hardening, do not serve anything
publicly with this.

    python3 serve.py            # port 8000, reachable on the LAN
    python3 serve.py 8080       # another port

Two things the stock `python3 -m http.server` gets wrong for this site:

1. It is single-threaded. The hero runs two <video> elements against the same
   file, so their requests block each other and the footage never appears.
   This server handles requests in threads.
2. It ignores Range requests, answering every one with the entire file. The
   browser then cannot seek, which the hero's delayed slice depends on, and a
   phone re-pulls the whole clip on every reload. This server answers 206.
"""
import os
import re
import socket
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
VIDEO = (".mov", ".mp4", ".webm", ".m4v")
RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")
CHUNK = 64 * 1024


class Handler(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map)
    extensions_map.update({
        ".mov": "video/quicktime",
        ".mp4": "video/mp4",
        ".m4v": "video/mp4",
        ".webm": "video/webm",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
    })

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Accept-Ranges", "bytes")
        # Markup and code always fresh; video cached so reloading on a phone
        # over wifi doesn't re-pull tens of megabytes every time.
        if self.path.lower().endswith(VIDEO):
            self.send_header("Cache-Control", "public, max-age=3600")
        else:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def copyfile(self, source, outputfile):
        # browsers abandon video connections constantly; not an error
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        header = self.headers.get("Range")
        if not header:
            return super().do_GET()

        path = self.translate_path(self.path)
        match = RANGE_RE.match(header.strip())
        if not match or not os.path.isfile(path):
            return super().do_GET()

        size = os.path.getsize(path)
        first, last = match.group(1), match.group(2)
        if first == "":
            if last == "":
                return super().do_GET()
            start = max(0, size - int(last))  # suffix range: trailing N bytes
            end = size - 1
        else:
            start = int(first)
            end = int(last) if last else size - 1

        if start >= size:
            self.send_response(416)
            self.send_header("Content-Range", "bytes */%d" % size)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        end = min(end, size - 1)
        length = end - start + 1

        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.send_header("Content-Length", str(length))
        self.end_headers()

        with open(path, "rb") as handle:
            handle.seek(start)
            remaining = length
            while remaining > 0:
                chunk = handle.read(min(CHUNK, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                remaining -= len(chunk)


def lan_ip():
    """The address this machine presents on the local network."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("192.168.1.1", 1))  # sends nothing; just picks the route
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


if __name__ == "__main__":
    # 0.0.0.0 so phones and tablets on the same network can reach it
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print("Mobile Cart PH — serving %s" % ROOT)
    print("  this machine : http://localhost:%d" % PORT)
    print("  same network : http://%s:%d" % (lan_ip(), PORT))
    print("Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
