"""Serve the built studio on loopback, with an optional native pywebview shell."""
from __future__ import annotations

import argparse
import errno
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
from threading import Event, Thread
from urllib.parse import unquote
import webbrowser

TITLE = 'SuperAI SonicBox Studio'


def default_dist() -> Path:
    # PyInstaller places --add-data resources under _MEIPASS.
    return Path(getattr(sys, '_MEIPASS', Path(__file__).resolve().parents[1])) / 'dist'


def resolve_index(dist_dir: Path | str) -> Path:
    root = Path(dist_dir).expanduser().resolve()
    index = root / 'index.html'
    if not index.is_file() or index.is_symlink():
        raise FileNotFoundError(f'Missing regular file {index}; run npm run build first')
    return index


def parse_port(value: str) -> int:
    if not value.isascii() or not value.isdecimal():
        raise argparse.ArgumentTypeError('port must be a decimal integer from 0 to 65535')
    port = int(value)
    if not 0 <= port <= 65535:
        raise argparse.ArgumentTypeError('port must be 0–65535')
    return port


def parser() -> argparse.ArgumentParser:
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument('--host', choices=('127.0.0.1', 'localhost'), default='127.0.0.1')
    cli.add_argument('--port', type=parse_port, default=0, help='preferred UI port; 0 or a busy port selects a free port')
    cli.add_argument('--dist-dir', type=Path, default=default_dist())
    cli.add_argument('--browser', action='store_true', help='use the system browser instead of pywebview')
    return cli


class StudioHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.css': 'text/css'}

    def log_message(self, format, *args):
        pass  # Do not log local URLs or query strings.

    def send_head(self):
        if self.headers.get('Host') != self.server.authority:
            self.send_error(403)
            return None
        path = unquote(self.path.partition('?')[0])
        parts = path.strip('/').split('/')
        if (not path.startswith('/') or '\\' in path or '\x00' in path
                or any(part in ('.', '..') for part in parts)):
            self.send_error(404)
            return None
        if parts[0] == 'assets':
            root = Path(self.directory)
            target = Path(self.translate_path(self.path)).resolve()
            if not target.is_relative_to(root / 'assets') or not target.is_file():
                self.send_error(404)
                return None
        elif path in ('/', '/index.html') or (parts[0] != 'api' and all('.' not in part for part in parts)):
            # Only extensionless UI routes fall back. Never serve HTML for missing
            # scripts, expose directory listings, or shadow bridge endpoints.
            self.path = '/index.html'
        else:
            self.send_error(404)
            return None
        return super().send_head()


@contextmanager
def serve(dist_dir: Path | str, host: str = '127.0.0.1', port: int = 0):
    root = resolve_index(dist_dir).parent
    if host not in ('127.0.0.1', 'localhost'):
        raise ValueError('UI host must be loopback')
    handler = partial(StudioHandler, directory=str(root))
    # Bind once, including when choosing an ephemeral port. Never probe then rebind.
    try:
        server = ThreadingHTTPServer(('127.0.0.1', port), handler)
    except OSError as exc:
        if not port or exc.errno != errno.EADDRINUSE:
            raise
        server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    with server:
        server.authority = f'{host}:{server.server_port}'
        thread = Thread(target=server.serve_forever, kwargs={'poll_interval': 0.1}, daemon=True)
        thread.start()
        try:
            yield f'http://{server.authority}/'
        finally:
            server.shutdown()
            thread.join()


def main(argv=None) -> int:
    cli = parser()
    args = cli.parse_args(argv)
    webview = None
    if not args.browser:
        try:
            import webview
        except ModuleNotFoundError as exc:
            if exc.name != 'webview':
                raise
            print('pywebview not installed; using browser mode.', file=sys.stderr)
    try:
        with serve(args.dist_dir, args.host, args.port) as url:
            if webview is not None:
                webview.create_window(TITLE, url, width=1440, height=900, min_size=(800, 680))
                webview.start()
            else:
                print(f'Studio: {url} (Ctrl+C to stop)', flush=True)
                webbrowser.open(url)
                Event().wait()
    except KeyboardInterrupt:
        pass
    except OSError as exc:
        cli.error(str(exc))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
