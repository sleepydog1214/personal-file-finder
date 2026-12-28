import unittest
from unittest.mock import patch

import app as finder


class SearchPrivacy(unittest.TestCase):
    def setUp(self):
        self.client = finder.app.test_client()
        self.home = self.client.get("/")
        with self.client.session_transaction() as session:
            self.csrf = session["csrf"]

    def test_keyword_is_a_csrf_protected_post_and_legacy_urls_are_scrubbed(self):
        self.assertIn(b'method="post" action="/search"', self.home.data)
        term = "synthetic-private-phrase"
        with patch.object(finder, "connected", return_value=True), \
                patch.object(finder, "search_dropbox", return_value=([], False)) as search:
            self.assertEqual(self.client.get("/search").status_code, 405)
            for csrf in ("", "wrong"):
                self.assertEqual(self.client.post("/search", data={"q": term, "csrf": csrf}).status_code, 403)
            legacy = self.client.get("/", query_string={"q": term})
            self.assertEqual((legacy.status_code, legacy.location), (303, "/"))
            self.assertNotIn(term.encode(), legacy.data)
            search.assert_not_called()
            page = self.client.post("/search", data={"csrf": self.csrf, "q": term, "source": "dropbox"})
            search.assert_called_once_with(term)
            self.assertEqual(page.status_code, 200)
            self.assertIn(term.encode(), page.data)
            self.assertNotIn(term, str(page.headers))
            self.assertEqual(page.headers["Referrer-Policy"], "no-referrer")
            self.assertEqual(page.headers["Cache-Control"], "no-store")
            self.assertNotIn(term.encode(), self.client.get("/").data)

    def test_unexpected_errors_exclude_private_values_from_app_logs(self):
        marker = "synthetic-private-value"
        with patch.dict(finder.app.config, TESTING=False, PROPAGATE_EXCEPTIONS=False), \
                patch.object(finder, "search_dropbox", side_effect=RuntimeError(marker)), \
                patch.object(finder, "connected", return_value=True), \
                self.assertLogs(finder.app.logger, level="ERROR") as log:
            page = self.client.post("/search", data={"csrf": self.csrf, "q": marker, "source": "dropbox"})
        self.assertEqual(page.status_code, 500)
        self.assertNotIn(marker.encode(), page.data)
        self.assertNotIn(marker, str(log.output))
        self.assertTrue(all(record.exc_info is None for record in log.records))
        self.assertIn("endpoint=search_files", str(log.output))
