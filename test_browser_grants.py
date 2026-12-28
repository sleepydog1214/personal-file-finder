"""One browser's cloud connection must never serve another browser. Synthetic only."""
import io
import time
import unittest
from unittest.mock import patch

import app as finder
from test_discovery import clip, dropbox


class BrowserGrantTests(unittest.TestCase):
    def setUp(self):
        for clean in (finder.TOKENS.clear, finder.clear_scan):
            clean()
            self.addCleanup(clean)
        clients = patch.dict(finder.CLIENTS, {"dropbox": "test-client", "onedrive": "test-client"})
        clients.start()
        self.addCleanup(clients.stop)
        self.first, self.second = finder.app.test_client(), finder.app.test_client()

    def csrf(self, client):
        client.get("/")
        with client.session_transaction() as session:
            return session["csrf"]

    def connect(self, client, token="first-token", provider="dropbox"):
        """Run the real connect and callback routes with a mocked token exchange."""
        client.post("/connect/" + provider, data={"csrf": self.csrf(client)})
        with client.session_transaction() as session:
            state = session["oauth"]["state"]
        body = b'{"access_token":"' + token.encode() + b'","expires_in":3600}'
        with patch.object(finder, "urlopen", return_value=io.BytesIO(body)):
            client.get("/callback/" + provider, query_string={"state": state, "code": "code"})

    def search(self, client):
        page = {"matches": [{"metadata": {"metadata": {".tag": "file", "name": "private.pdf"}}}]}
        with patch.object(finder, "api_json", return_value=page) as api:
            response = client.post("/search", data={"csrf": self.csrf(client), "q": "x", "source": "dropbox"})
        return response, api

    def test_other_browser_cannot_see_or_search_a_connection(self):
        self.connect(self.first)
        self.assertIn(b"Connected for this session", self.first.get("/").data)
        self.assertNotIn(b"Connected for this session", self.second.get("/").data)
        page, api = self.search(self.second)
        api.assert_not_called()
        self.assertIn(b"Dropbox is not connected", page.data)
        self.assertNotIn(b"private.pdf", page.data)
        page, api = self.search(self.first)
        self.assertEqual(api.call_args.args[1], "first-token")
        self.assertIn(b"private.pdf", page.data)

    def test_video_scan_uses_only_the_starting_browsers_connection(self):
        self.connect(self.first)
        with patch.object(finder, "api_json", return_value=dropbox(clip("private.avi"))) as api:
            page = self.second.post("/videos", data={"csrf": self.csrf(self.second), "gb": "5"})
        api.assert_not_called()
        self.assertNotIn(b"private.avi", page.data)

    def test_each_browser_uses_and_disconnects_its_own_account(self):
        self.connect(self.first, "first-token")
        self.connect(self.second, "second-token")
        for client, token in ((self.first, "first-token"), (self.second, "second-token")):
            self.assertEqual(self.search(client)[1].call_args.args[1], token)
        self.second.post("/disconnect/dropbox", data={"csrf": self.csrf(self.second)})
        self.search(self.second)[1].assert_not_called()
        self.assertEqual(self.search(self.first)[1].call_args.args[1], "first-token")

    def test_other_browser_connecting_or_disconnecting_keeps_a_running_scan(self):
        self.connect(self.first)
        with patch.object(finder, "api_json", return_value=dropbox(clip("a.avi"), cursor="more")):
            self.first.post("/videos", data={"csrf": self.csrf(self.first), "gb": "5", "source": "dropbox"})
        scan = finder.active_scan
        self.assertIsNotNone(scan)
        self.connect(self.second, "second-token")
        self.second.post("/disconnect/dropbox", data={"csrf": self.csrf(self.second)})
        self.assertIs(finder.active_scan, scan)
        self.first.post("/disconnect/dropbox", data={"csrf": self.csrf(self.first)})
        self.assertIsNone(finder.active_scan)

    def test_cookie_and_page_never_contain_the_token(self):
        self.connect(self.first)
        page = self.first.get("/")
        with self.first.session_transaction() as session:
            self.assertNotIn("first-token", str(dict(session)))
            self.assertNotIn(session["browser"].encode(), page.data)
        self.assertNotIn(b"first-token", page.data)

    def test_expired_connections_of_closed_browsers_are_dropped(self):
        self.connect(self.first)
        for held in finder.TOKENS.values():
            held["dropbox"]["expires"] = time.time() - 1
        self.connect(self.second, "second-token")
        self.assertNotIn("first-token", str(finder.TOKENS))
        self.assertIn("second-token", str(finder.TOKENS))


if __name__ == "__main__":
    unittest.main()
