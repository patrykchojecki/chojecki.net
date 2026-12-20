"""Serve the built site to the two Playwright workers on loopback."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys


class SiteServer(ThreadingHTTPServer):
    # Older Python releases queue just five connections. Simultaneous page
    # loads in Chromium and WebKit can reset image and stylesheet requests.
    request_queue_size = 128


if __name__ == "__main__":
    site = Path(__file__).resolve().parents[2] / "_site"
    if not (site / "index.html").is_file():
        sys.exit("Run npm run build before starting the browser tests.")
    handler = partial(SimpleHTTPRequestHandler, directory=site)
    with SiteServer(("127.0.0.1", int(sys.argv[1])), handler) as server:
        server.serve_forever()
