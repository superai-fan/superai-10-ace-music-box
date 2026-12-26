import argparse
import errno
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from http.client import HTTPConnection
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

import pywebview_launcher as launcher


class LauncherTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dist = Path(temp.name) / 'dist'
        self.dist.mkdir()
        (self.dist / 'index.html').write_text('studio', encoding='utf-8')
        (self.dist / 'assets').mkdir()
        (self.dist / 'assets' / 'app.js').write_text('void 0', encoding='utf-8')

    def test_config_and_port_bounds(self):
        cli = launcher.parser()
        args = cli.parse_args([])
        self.assertEqual((args.host, args.port), ('127.0.0.1', 0))
        self.assertEqual(args.dist_dir, Path(__file__).resolve().parents[1] / 'dist')
        args = cli.parse_args(['--host', 'localhost', '--port', '65535', '--dist-dir', str(self.dist)])
        self.assertEqual((args.host, args.port, args.dist_dir), ('localhost', 65535, self.dist))
        for invalid in ('-1', '65536'):
            with self.assertRaises(argparse.ArgumentTypeError):
                launcher.parse_port(invalid)
        with self.assertRaises(ValueError), launcher.serve(self.dist, '0.0.0.0'):
            self.fail('non-local binding')

    def test_cli_rejects_bad_arguments_before_starting_server(self):
        with patch.object(launcher, 'serve') as serve:
            for argv in (['--port', '1_2'], ['--port', 'abc'], ['--port', '65536'],
                         ['--host', '0.0.0.0'], ['--dist-dir'], ['--por', '80']):
                error = StringIO()
                with self.subTest(argv=argv), redirect_stderr(error), self.assertRaises(SystemExit) as exit_info:
                    launcher.main(argv)
                self.assertEqual(exit_info.exception.code, 2)
                self.assertIn('error:', error.getvalue())
                self.assertNotIn('Traceback', error.getvalue())
            serve.assert_not_called()

    def test_help_and_browser_flag_without_gui(self):
        output = StringIO()
        with redirect_stdout(output), self.assertRaises(SystemExit) as exit_info:
            launcher.main(['--help'])
        self.assertEqual(exit_info.exception.code, 0)
        for flag in ('--host', '--port', '--dist-dir', '--browser'):
            self.assertIn(flag, output.getvalue())
        self.assertTrue(launcher.parser().parse_args(['--browser']).browser)

    def test_resolve_dist_and_frozen_bundle(self):
        with patch.object(sys, '_MEIPASS', str(self.dist.parent), create=True):
            self.assertEqual(launcher.resolve_index(launcher.default_dist()), self.dist / 'index.html')
        with self.assertRaisesRegex(FileNotFoundError, 'npm run build'):
            launcher.resolve_index(self.dist / 'assets')

    def test_ephemeral_port_selection_and_shutdown(self):
        with launcher.serve(self.dist) as first, launcher.serve(self.dist) as second:
            port = urlsplit(first).port
            self.assertGreater(port, 0)
            self.assertNotEqual(port, urlsplit(second).port)
        with launcher.serve(self.dist, port=port) as restarted:
            self.assertEqual(restarted, first)

    def request(self, url, path, method='GET', headers=None):
        conn = HTTPConnection(urlsplit(url).netloc, timeout=2)
        try:
            conn.request(method, path, headers=headers or {})
            res = conn.getresponse()
            return res.status, res.getheader('Content-Type'), res.read()
        finally:
            conn.close()

    def test_busy_port_falls_back_without_displacing_first_server(self):
        with launcher.serve(self.dist) as first:
            with launcher.serve(self.dist, 'localhost', urlsplit(first).port) as second:
                self.assertEqual(urlsplit(second).hostname, 'localhost')
                self.assertNotEqual(urlsplit(first).port, urlsplit(second).port)
                for url in (first, second):
                    self.assertEqual(self.request(url, '/'), (200, 'text/html', b'studio'))

    def test_bind_errors_other_than_busy_are_not_masked(self):
        with patch.object(launcher, 'ThreadingHTTPServer', side_effect=PermissionError(errno.EACCES, 'denied')) as bind:
            with self.assertRaises(PermissionError), launcher.serve(self.dist, port=80):
                self.fail('unexpected fallback')
            bind.assert_called_once()

    def test_spa_fallback_and_static_files(self):
        with launcher.serve(self.dist) as url:
            for path in ('/', '/index.html?v=1', '/studio', '/studio/takes/42?view=mix', '/library/'):
                with self.subTest(path=path):
                    self.assertEqual(self.request(url, path), (200, 'text/html', b'studio'))
            self.assertEqual(self.request(url, '/studio/mixer', 'HEAD'), (200, 'text/html', b''))
            self.assertEqual(self.request(url, '/assets/app.js?v=2'), (200, 'text/javascript', b'void 0'))

    def test_no_fallback_for_assets_api_traversal_or_wrong_host(self):
        with launcher.serve(self.dist) as url:
            for path in ('/assets', '/assets/', '/assets/missing', '/assets/app.css', '/missing.js',
                         '/assets/%2e%2e/index.html', '/%2E%2E/private', '/foo%5cbar', '/%00', '/api', '/api/jobs'):
                with self.subTest(path=path):
                    self.assertEqual(self.request(url, path)[0], 404)
            self.assertEqual(self.request(url, '/', headers={'Host': 'example.org'})[0], 403)

    def test_native_shell_without_gui_dependency(self):
        webview = Mock()
        with patch.dict(sys.modules, webview=webview):
            self.assertEqual(launcher.main(['--dist-dir', str(self.dist)]), 0)
        webview.start.assert_called_once_with()
        self.assertTrue(webview.create_window.call_args.args[1].startswith('http://127.0.0.1:'))

    def test_native_start_failure_releases_the_bound_port(self):
        webview = Mock()
        webview.start.side_effect = RuntimeError('window startup failed')
        with patch.dict(sys.modules, webview=webview), self.assertRaisesRegex(RuntimeError, 'startup failed'):
            launcher.main(['--dist-dir', str(self.dist), '--port', '0'])
        original = webview.create_window.call_args.args[1]
        with launcher.serve(self.dist, port=urlsplit(original).port) as restarted:
            self.assertEqual(restarted, original)
            self.assertEqual(self.request(restarted, '/')[2], b'studio')

    def test_electron_targets_and_resource_allowlist(self):
        config = json.loads(Path(__file__).with_name('electron-config.json').read_text(encoding='utf-8'))
        self.assertIn('nsis', config['win']['target'])
        self.assertIn('dmg', config['mac']['target'])
        self.assertEqual(config['extraResources'][0]['filter'], ['index.html', 'assets/**/*'])


if __name__ == '__main__':
    unittest.main()
