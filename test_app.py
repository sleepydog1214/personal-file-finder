import io
import time
import unittest
from contextlib import contextmanager
from unittest.mock import patch
from urllib.error import URLError
import app as finder

class FinderTests(unittest.TestCase):
    def setUp(self):
        finder.app.config["TESTING"] = True
        finder.TOKENS.clear()
        self.client = finder.app.test_client()
        self.client.get("/")
        with self.client.session_transaction() as session:
            self.browser = session["browser"]
        self.grants = finder.TOKENS[self.browser] = {}

    @contextmanager
    def as_browser(self):
        """Request context that carries this browser's session."""
        with finder.app.test_request_context():
            finder.session["browser"] = self.browser
            yield

    def tearDown(self):
        finder.TOKENS.clear()

    def csrf(self):
        self.client.get("/")
        with self.client.session_transaction() as session:
            return session["csrf"]

    def test_home_and_guards(self):
        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"Personal File Finder", page.data)
        self.assertEqual(self.client.post("/connect/dropbox").status_code, 403)
        self.assertEqual(self.client.get("/", headers={"Host": "evil.example"}).status_code, 403)

    def test_oauth_state_and_exchange(self):
        with patch.dict(finder.CLIENTS, {"dropbox": "test-client"}):
            csrf = self.csrf()
            response = self.client.post("/connect/dropbox", data={"csrf": csrf})
            self.assertIn("code_challenge=", response.location)
            with self.client.session_transaction() as session:
                state = session["oauth"]["state"]
            with patch.object(finder, "urlopen", return_value=io.BytesIO(b'{"access_token":"fake","expires_in":3600}')):
                response = self.client.get("/callback/dropbox", query_string={"state": state, "code": "code"})
            self.assertEqual(response.status_code, 302)
            with self.as_browser():
                self.assertTrue(finder.connected("dropbox"))
            self.assertEqual(finder.TOKENS[self.browser]["dropbox"]["value"], "fake")
            self.assertEqual(self.client.get("/callback/dropbox?state=bad&code=x").status_code, 400)

    def test_connect_redirects_stay_inside_form_action(self):
        # Chromium checks form-action on each redirect after the Connect form.
        # Microsoft sends personal accounts on to login.live.com (seen 2026-12-30).
        policy = self.client.get("/").headers["Content-Security-Policy"]
        allowed = next(part.split()[1:] for part in policy.split(";") if part.split()[0] == "form-action")
        for host in ("https://www.dropbox.com", "https://login.microsoftonline.com", "https://login.live.com"):
            self.assertIn(host, allowed)
        with patch.dict(finder.CLIENTS, {"onedrive": "test-client"}):
            response = self.client.post("/connect/onedrive", data={"csrf": self.csrf()})
        self.assertTrue(response.location.startswith(finder.AUTH_URLS["onedrive"] + "?"))

    def test_dropbox_pagination_and_file_only(self):
        self.grants["dropbox"] = {"value": "fake", "expires": time.time() + 60}
        pages = [
            {"matches": [{"metadata": {"metadata": {".tag": "file", "name": "a.mp4", "path_display": "/a.mp4", "size": 10}}}], "has_more": True, "cursor": "next"},
            {"matches": [{"metadata": {"metadata": {".tag": "folder", "name": "folder"}}}], "has_more": False},
        ]
        with self.as_browser(), patch.object(finder, "api_json", side_effect=pages) as api:
            rows, more = finder.search_dropbox("a")
        self.assertEqual([row["name"] for row in rows], ["a.mp4"])
        self.assertFalse(more)
        self.assertEqual(api.call_count, 2)

    def test_onedrive_pagination_host_guard(self):
        self.grants["onedrive"] = {"value": "fake", "expires": time.time() + 60}
        with self.as_browser(), patch.object(finder, "api_json", return_value={"value": [], "@odata.nextLink": "https://evil.example/"}):
            with self.assertRaises(ValueError):
                finder.search_onedrive("clip")

    def test_results_filter_and_escape(self):
        self.grants.update({p: {"value": "fake", "expires": time.time() + 60} for p in finder.CLIENTS})
        rows = [{"source": "OneDrive", "name": "<clip>.MP4", "path": "/movies", "modified": "", "size": 3, "url": "javascript:alert(1)"}, {"source": "Dropbox", "name": "note.txt", "path": "/note.txt", "modified": "", "size": 4, "url": ""}]
        with patch.object(finder, "search_dropbox", return_value=(rows, False)), patch.object(finder, "search_onedrive", return_value=([], False)):
            page = self.client.post("/search", data={"csrf": self.csrf(), "q": "clip", "ext": "mp4"})
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"&lt;clip&gt;.MP4", page.data)
        self.assertNotIn(b"note.txt", page.data)
        self.assertNotIn(b"javascript:alert", page.data)

    def test_provider_failure_is_visible(self):
        self.grants["dropbox"] = {"value": "fake", "expires": time.time() + 60}
        with patch.object(finder, "search_dropbox", side_effect=URLError("offline")):
            page = self.client.post("/search", data={"csrf": self.csrf(), "q": "clip", "source": "dropbox"})
        self.assertIn(b"Dropbox search failed", page.data)

if __name__ == "__main__":
    unittest.main()

