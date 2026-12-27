import time
import unittest
from unittest.mock import patch
from urllib.error import URLError

import app as finder
from discovery import GB, GRAPH, LIST, Listing, best_matches, video


def clip(name, size=5 * GB):
    return {".tag": "file", "name": name, "size": size, "path_lower": "/archive/" + name.lower(),
            "path_display": "/Archive/" + name}


def dropbox(*files, cursor=""):
    return {"entries": list(files), "has_more": bool(cursor), "cursor": cursor}


def drive(*items, next_page=""):
    key = "@odata.nextLink" if next_page else "@odata.deltaLink"
    return {"value": list(items), key: next_page or GRAPH + "done"}


def movie(key, name, size=5 * GB):
    return {"id": key, "name": name, "size": size, "file": {"mimeType": "video/x-msvideo"},
            "parentReference": {"id": "f"}, "webUrl": "https://onedrive.live.com/view"}


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        finder.TOKENS.clear()
        finder.clear_scan()
        self.client = finder.app.test_client()
        self.client.get("/")
        with self.client.session_transaction() as session:
            self.form = {"csrf": session["csrf"], "gb": "5", "format": ".MP4", "source": "all"}
        for provider in finder.CLIENTS:
            finder.TOKENS[provider] = {"value": "mock-" + provider, "expires": time.time() + 3600}

    def tearDown(self):
        finder.TOKENS.clear()
        finder.clear_scan()

    def start(self, **args):
        return self.client.post("/videos", data={**self.form, **args})

    def advance(self, client=None, **args):
        return (client or self.client).post("/videos", data={"csrf": self.form["csrf"],
            "scan": finder.active_scan["id"], **args}, headers={"X-Scan": "page"})

    def test_home_movies_wrong_extension_and_count(self):
        # Three distinct files with no matching title or requested extension.
        pages = [
            dropbox(clip("001.AVI", 4_850_000_000), clip("large.zip"), clip("teaser.mp4", GB), cursor="opaque"),
            drive(movie("2", "002.avi", 5_100_000_000), next_page=GRAPH + "next"),
            dropbox(clip("003.Avi", 5_400_000_000)),
            drive({"id": "r", "root": {}, "folder": {}, "name": "root"},
                  {"id": "f", "name": "Transfers", "parentReference": {"id": "r"}, "folder": {}}),
        ]
        with patch.object(finder, "api_json", side_effect=pages) as api:
            first = self.start()
            self.assertEqual(first.status_code, 200)
            self.assertIn(b"Continue search", first.data)
            self.assertNotIn(b"opaque", first.data)
            self.assertNotIn(b"@odata", first.data)
            self.assertNotIn(b"mock-", first.data)
            final = self.advance()
        self.assertEqual(final.status_code, 200)
        self.assertEqual(final.headers["Cache-Control"], "no-store")
        self.assertNotIn(b"Continue search", final.data)
        self.assertNotIn(b"large.zip", final.data)
        self.assertIn(b"/Transfers/002.avi", final.data)
        self.assertIn(b"/Archive/003.Avi", final.data)
        self.assertIn(b"4.85", final.data)
        self.assertIn(b"0.10", final.data)
        order = [final.data.index(f) for f in (b"002.avi", b"001.AVI", b"003.Avi", b"teaser.mp4")]
        self.assertEqual(order, sorted(order))
        self.assertEqual(api.call_args_list[0].args[0], LIST)
        self.assertTrue(api.call_args_list[0].args[2]["recursive"])
        self.assertIn("/root/delta", api.call_args_list[1].args[0])
        self.assertEqual(api.call_args_list[2].args, (LIST + "/continue", "mock-dropbox", {"cursor": "opaque"}))
        self.assertEqual(api.call_args_list[3].args, (GRAPH + "next", "mock-onedrive", None))
        self.assertIsNone(finder.active_scan)

    def test_partial_failure_no_private_error_and_html_escaped(self):
        row = movie("m", "<b>.AVI")
        row["webUrl"] = "javascript:alert(1)"
        with patch.object(finder, "api_json", side_effect=[URLError("private detail"), drive(row)]):
            page = self.start()
        self.assertIn(b"Incomplete", page.data)
        self.assertIn(b"&lt;b&gt;.AVI", page.data)
        self.assertNotIn(b"javascript:", page.data)
        self.assertNotIn(b"private detail", page.data)

    def test_bad_cursor_and_missing_completion_are_not_success(self):
        for page in ({"value": [], "@odata.nextLink": "https://graph.microsoft.com.evil.test/"},
                     {"value": []}, {"value": None}):
            with patch.object(finder, "api_json", return_value=page) as api:
                response = self.start(source="onedrive")
                self.assertIn(b"Incomplete", response.data)
                self.assertEqual(api.call_count, 1)

    def test_changes_do_not_duplicate_files_or_show_deleted_items(self):
        with patch.object(finder, "api_json", side_effect=[
                dropbox(clip("gone.avi"), {".tag": "deleted", "path_lower": "/archive"}),
                drive(movie("a", "old.avi"), movie("a", "new.avi"), movie("b", "gone.avi"),
                      {"id": "b", "deleted": {}})]):
            page = self.start()
        self.assertIn(b"new.avi", page.data)
        self.assertNotIn(b"old.avi", page.data)
        self.assertNotIn(b"gone.avi", page.data)
        self.assertIn(b"1 of 1", page.data)

    def test_onedrive_folder_deletion_across_pages_removes_only_its_tree(self):
        # A folder deletion may be the only marker for the whole subtree.
        def folder(key, name, parent):
            return {"id": key, "folder": {}, "name": name, "parentReference": {"id": parent}}

        def child(key, name, parent):
            return dict(movie(key, name), parentReference={"id": parent})

        pages = [
            drive({"id": "r", "root": {}, "folder": {}, "name": "root"},
                  folder("d", "Archive", "r"), folder("s", "Archive copy", "r"),
                  folder("g", "Reel", "f"), folder("f", "Transfers", "d"),
                  child("1", "direct.avi", "d"), child("2", "nested.avi", "g"),
                  child("3", "keep.avi", "s"), child("4", "moved.avi", "f"),
                  next_page=GRAPH + "page2"),
            drive(child("4", "moved.avi", "s"), {"id": "d", "deleted": {}}),
        ]
        with patch.object(finder, "api_json", side_effect=pages):
            first = self.start(source="onedrive")
            self.assertIn(b"/Archive/Transfers/Reel/nested.avi", first.data)
            self.assertIn(b"/Archive/direct.avi", first.data)
            listing = finder.active_scan["listings"][0]
            final = self.advance()

        self.assertEqual(final.status_code, 200)
        self.assertNotIn(b"direct.avi", final.data)
        self.assertNotIn(b"nested.avi", final.data)
        self.assertIn(b"/Archive copy/keep.avi", final.data)
        self.assertIn(b"/Archive copy/moved.avi", final.data)
        self.assertIn(b"2 of 2", final.data)
        self.assertEqual(set(listing.folders), {"r", "s"})
        self.assertEqual(set(listing.matches), {"3", "4"})

    def test_onedrive_deletes_nested_folder_even_if_parent_record_is_missing(self):
        listing = Listing("onedrive")
        entries = [movie("video", "nested.avi"),
                   {"id": "f", "folder": {}, "name": "Child", "parentReference": {"id": "missing"}},
                   {"id": "missing", "deleted": {}}, {"id": "missing", "deleted": {}}]
        for entry in entries:
            listing.onedrive_item(entry, 5 * GB, "")
        self.assertFalse(listing.folders)
        self.assertFalse(listing.matches)

    def test_inputs_and_csrf(self):
        self.assertIn(b"Find videos", self.client.get("/").data)
        self.assertEqual(self.client.post("/videos").status_code, 403)
        for bad in ("0", "-1", "nan", "1e9", "100001", "", "inf", "5.0001"):
            self.assertEqual(self.start(gb=bad).status_code, 400, bad)
        self.assertEqual(self.start(format="<tag>").status_code, 400)
        self.assertEqual(self.start(source="other").status_code, 400)
        self.assertEqual(self.start(scan="stale").status_code, 409)

    def test_scoped_to_browser_and_disconnect_interrupts(self):
        with patch.object(finder, "api_json", return_value=dropbox(cursor="next")) as api:
            self.start(source="dropbox")
            other = finder.app.test_client()
            other.get("/")
            with other.session_transaction() as session:
                self.assertEqual(self.advance(other, csrf=session["csrf"]).status_code, 409)
            self.assertEqual(self.advance(scan="incorrect").status_code, 409)
            self.client.post("/disconnect/dropbox", data=self.form)
            self.assertIsNone(finder.active_scan)
            self.assertEqual(api.call_count, 1)

    def test_expired_connection_clears_previous_hits(self):
        with patch.object(finder, "api_json", return_value=dropbox(clip("expired.avi"), cursor="x")) as api:
            self.start(source="dropbox")
            finder.TOKENS["dropbox"]["expires"] = 0
            result = self.advance()
            self.assertNotIn(b"expired.avi", result.data)
            self.assertIn(b"expired", result.data)
            self.assertEqual(api.call_count, 1)

    def test_more_than_five_pages_and_cap(self):
        pages = [dropbox(cursor=str(n)) for n in range(6)] + [dropbox(clip("late.avi"))]
        with patch.object(finder, "api_json", side_effect=pages):
            self.start(source="dropbox")
            for _ in range(6):
                response = self.advance()
            self.assertIn(b"late.avi", response.data)
        with patch("discovery.MAX_ENTRIES", 1), patch.object(finder, "api_json",
                return_value=dropbox(clip("a.mp4"), clip("b.mp4"))):
            result = self.start(source="dropbox")
            self.assertIn(b"safety limit", result.data)
            self.assertIn(b"a.mp4", result.data)
            self.assertNotIn(b"b.mp4", result.data)

    def test_idle_scan_is_discarded_and_cannot_resume(self):
        with patch.object(finder, "api_json", return_value=dropbox(clip("private.mov"), cursor="more")):
            page = self.start(source="dropbox")
        self.assertIn(b"videos.js", page.data)
        scan = finder.active_scan
        self.assertNotIn(b"private.mov", page.headers.get("Set-Cookie", "").encode())
        finder.expire_scan(scan["id"], scan["deadline"] - 1)
        self.assertIs(finder.active_scan, scan)
        with patch.object(finder.time, "monotonic", return_value=scan["deadline"] + 1):
            self.assertEqual(self.advance().status_code, 409)
        self.assertIsNone(finder.active_scan)

    def test_filter_source_and_top_100(self):
        files = [clip(f"take-{n:03d}.avi", 5 * GB + n) for n in reversed(range(105))]
        with patch.object(finder, "api_json", return_value=dropbox(*files)) as api:
            response = self.start(source="dropbox", format="")
        api.assert_called_once()
        self.assertIn(b"100 of 105", response.data)
        self.assertIn(b"take-000.avi", response.data)
        self.assertNotIn(b"take-100.avi", response.data)
        self.assertNotIn(b"<strong>OneDrive</strong>", response.data)

    def test_metadata_requests_do_not_follow_redirects(self):
        guard = finder.NoRedirects()
        self.assertIsNone(guard.redirect_request(None, None, 302, "", {}, "https://example.org/"))

    def test_rank_and_format(self):
        self.assertIsNone(video("x.avi", None, GB, ""))
        self.assertIsNone(video("x.txt", GB, GB, ""))
        self.assertIsNotNone(video("untitled", GB, GB, "", "video/quicktime"))
        listing = Listing("dropbox")
        for name in ["a.avi", "z.MP4"]:
            listing.dropbox_item(clip(name), 5 * GB, "mp4")
        rows, count = best_matches([listing])
        self.assertEqual(count, 2)
        self.assertEqual(rows[0]["name"], "z.MP4")
