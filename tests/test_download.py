import http.client
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import build_site


class DownloadRetries(unittest.TestCase):
    url = 'https://raw.githubusercontent.com/example/project/pinned/file?existing=value'

    def http_error(self, code):
        return urllib.error.HTTPError(self.url, code, 'Fixture failure', {}, io.BytesIO())

    def test_transient_http_and_network_failures_recover(self):
        failures = [self.http_error(code) for code in (429, 500, 502, 503, 504)] + [
            urllib.error.URLError('connection lost'), TimeoutError('timed out'),
            ConnectionResetError('reset'), http.client.IncompleteRead(b'partial'),
            http.client.RemoteDisconnected('closed')]
        for failure in failures:
            with self.subTest(failure=repr(failure)), patch.object(build_site.urllib.request, 'urlopen',
                    side_effect=[failure, io.BytesIO(b'exact payload')]) as opened, patch.object(build_site.time, 'sleep') as sleep:
                self.assertEqual(build_site.download(self.url, 13), b'exact payload')
                self.assertEqual(opened.call_count, 2)
                sleep.assert_called_once_with(1)
                self.assertEqual(opened.call_args.kwargs, {'timeout': 60})

    def test_repeated_failure_stops_after_four_attempts(self):
        for error in (self.http_error(503), urllib.error.URLError('unavailable')):
            with self.subTest(error=repr(error)), patch.object(build_site.urllib.request, 'urlopen',
                    side_effect=error) as opened, patch.object(build_site.time, 'sleep') as sleep:
                with self.assertRaises(type(error)) as raised:
                    build_site.download(self.url)
                self.assertIs(raised.exception, error)
                self.assertEqual(opened.call_count, 4)
                self.assertEqual([c.args[0] for c in sleep.call_args_list], [1, 2, 4])

    def test_permanent_http_errors_are_not_retried(self):
        for code in (400, 401, 403, 404):
            error = self.http_error(code)
            with self.subTest(code=code), patch.object(build_site.urllib.request, 'urlopen',
                    side_effect=error) as opened, patch.object(build_site.time, 'sleep') as sleep:
                with self.assertRaises(urllib.error.HTTPError) as raised:
                    build_site.download(self.url)
                self.assertIs(raised.exception, error)
                opened.assert_called_once()
                sleep.assert_not_called()

    def test_raw_503_retry_bypasses_cache_without_changing_source(self):
        with patch.object(build_site.urllib.request, 'urlopen', side_effect=[self.http_error(503),
                self.http_error(503), io.BytesIO(b'ok')]) as opened, patch.object(build_site.time, 'time_ns',
                side_effect=[123, 124]), patch.object(build_site.time, 'sleep'):
            self.assertEqual(build_site.download(self.url), b'ok')
        self.assertEqual([c.args[0].full_url for c in opened.call_args_list],
                         [self.url, self.url + '&release_retry=123', self.url + '&release_retry=124'])
        asset_url = 'https://github.com/example/project/releases/download/v1/file.zip?signature=keep'
        with patch.object(build_site.urllib.request, 'urlopen', side_effect=[self.http_error(503),
                io.BytesIO(b'ok')]) as opened, patch.object(build_site.time, 'sleep'):
            build_site.download(asset_url)
        self.assertEqual([c.args[0].full_url for c in opened.call_args_list], [asset_url, asset_url])

    def test_size_and_checksum_validation_are_not_retried(self):
        with patch.object(build_site.urllib.request, 'urlopen', return_value=io.BytesIO(b'12345')) as opened, patch.object(build_site.time, 'sleep') as sleep:
            with self.assertRaisesRegex(ValueError, 'exceeds limit'):
                build_site.download(self.url, 4)
            opened.assert_called_once()
            sleep.assert_not_called()
        with patch.object(build_site.urllib.request, 'urlopen', return_value=io.BytesIO(b'bad checksum index')) as opened, patch.object(build_site.time, 'sleep') as sleep:
            with self.assertRaisesRegex(ValueError, 'checksum record'):
                build_site.sums(build_site.download(self.url))
            opened.assert_called_once()
            sleep.assert_not_called()
        with tempfile.TemporaryDirectory() as tmp, patch.object(build_site.urllib.request, 'urlopen', return_value=io.BytesIO(b'bad archive')) as opened, patch.object(build_site.time, 'sleep') as sleep:
            with self.assertRaisesRegex(ValueError, 'archive checksum mismatch'):
                build_site.unpack(build_site.download(self.url), '0' * 64, 'example', '1.2.3', Path(tmp)/'board')
            opened.assert_called_once()
            sleep.assert_not_called()
            self.assertFalse((Path(tmp)/'board').exists())


if __name__ == '__main__':
    unittest.main()
