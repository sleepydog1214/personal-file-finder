"""Deterministic timing tests; no real sleeping, connections or files."""
from http.client import IncompleteRead
from unittest import TestCase
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from recovery import backoff, retry_after


class RecoveryTests(TestCase):
    def test_dates_seconds_and_invalid_hints(self):
        with patch("recovery.time.time", return_value=1445412470):
            self.assertEqual(retry_after("Wed, 21 Oct 2015 07:28:00 GMT"), 10)
            self.assertEqual(retry_after("Wed, 21 Oct 2015 07:27:59 GMT"), 9)
        self.assertEqual(retry_after(" 000000000009 "), 9)
        for value in ("", None, "-1", "bad", "5.2"):
            self.assertEqual(retry_after(value), 0)

    def test_only_retry_transient_listing_failures(self):
        for code in (401, 403, 404, 409, 410):
            self.assertIsNone(backoff(HTTPError("mock", code, "", {}, None), 0))
        for error in (URLError("invalid"), ValueError(), PermissionError()):
            self.assertIsNone(backoff(error, 0))
        for error in (TimeoutError(), URLError(TimeoutError()), ConnectionResetError(),
                      IncompleteRead(b""), HTTPError("mock", 429, "", None, None),
                      HTTPError("mock", 503, "", {"Retry-After": "invalid"}, None)):
            delay = backoff(error, 2)
            self.assertGreaterEqual(delay, 8)
            self.assertLess(delay, 9)
