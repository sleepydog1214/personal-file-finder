"""Result actions with synthetic metadata, responses, and grants only."""
import io
import json
import re
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

import app as finder
import media
from test_discovery import clip, drive, dropbox, movie

JPEG = b"\xff\xd8\xffpreview"
DB_LINK = "https://dl.dropboxusercontent.com/apitl/temporary"
MS_LINK = "https://example.files.1drv.com/temp?sig=temporary"


def actions(response, route="download"):
    return re.findall(r'"/' + route + r'/([A-Za-z0-9_-]+)"', response.get_data(as_text=True))


def graph_redirect(url=MS_LINK):
    return HTTPError("https://graph.microsoft.com/", 302, "", {"Location": url}, io.BytesIO())


class MediaTests(unittest.TestCase):
    def setUp(self):
        self.grants = {p: {"value": "synthetic-" + p, "expires": time.time() + 3600, "content": True}
                       for p in finder.CLIENTS}
        self.addCleanup(finder.clear_scan)
        self.client = finder.app.test_client()
        self.client.get("/")
        with self.client.session_transaction() as session:
            self.csrf = session["csrf"]
            self.browser = session["browser"]
        tokens = patch.dict(finder.TOKENS, {self.browser: self.grants}, clear=True)
        tokens.start()
        self.addCleanup(tokens.stop)

    def query(self, provider, *items):
        if provider == "dropbox":
            page = {"matches": [{"metadata": {"metadata": {".tag": "file", **item}}} for item in items]}
        else:
            page = {"value": [{"file": {}, **item} for item in items]}
        with patch.object(finder, "api_json", return_value=page) as api:
            response = self.client.post("/search", data={"csrf": self.csrf, "q": "sample", "source": provider})
            self.assertEqual(api.call_count, 1)  # no bulk prefetch of file links
        self.assertEqual(response.status_code, 200)
        return response

    def test_only_images_get_lazy_previews_all_files_get_downloads(self):
        for provider in finder.CLIENTS:
            with self.subTest(provider=provider):
                page = self.query(provider, {"id": "id:private1", "name": "sample.JPG"},
                                  {"id": "id:private2", "name": "sample.PDF"},
                                  {"id": "id:private3", "name": "sample.heic"},
                                  {"name": "no-key.png"})
                self.assertEqual(len(actions(page)), 3)
                self.assertEqual(len(actions(page, "thumbnail")), 2)
                self.assertEqual(page.data.count(b'loading="lazy"'), 2)
                for value in (b"id:private", b"synthetic-", b"temporary", b"Bearer "):
                    self.assertNotIn(value, page.data)
                handle = next(iter(set(actions(page)) - set(actions(page, "thumbnail"))))
                with patch.object(media, "thumbnail") as fetch:
                    self.assertEqual(self.client.get("/thumbnail/" + handle).status_code, 404)
                    fetch.assert_not_called()

    def test_onedrive_mime_without_extension_and_no_folder(self):
        page = self.query("onedrive", {"name": "sample", "id": "hidden", "file": {"mimeType": "image/png"}},
                          {"name": "other.mp4", "id": "clip"})
        self.assertEqual(len(actions(page, "thumbnail")), 1)
        self.assertIn(b'aria-label="Download sample from OneDrive"', page.data)

    def test_dropbox_metadata_only_and_opt_in(self):
        self.grants["dropbox"]["content"] = False
        with patch.dict(finder.CLIENTS, {"dropbox": "test"}):
            page = self.query("dropbox", {"name": "sample.jpg", "id": "id:a"})
            self.assertFalse(actions(page) or actions(page, "thumbnail"))
            self.assertIn(b"Enable previews and downloads", page.data)
            for extra in ("no", "yes"):
                page = self.client.post("/connect/dropbox", data={"csrf": self.csrf, "content": extra})
                params = parse_qs(urlsplit(page.location).query)
                self.assertEqual(params["scope"], ["files.metadata.read" + (" files.content.read" if extra == "yes" else "")])
            with patch.object(finder, "urlopen", return_value=io.BytesIO(
                    b'{"access_token":"mock","scope":"files.metadata.read files.content.read"}')):
                self.client.get("/callback/dropbox", query_string={"state": params["state"][0], "code": "test"})
            self.assertTrue(finder.TOKENS[self.browser]["dropbox"]["content"])

    def test_dropbox_provider_thumbnail_and_direct_download(self):
        row = self.query("dropbox", {"name": "example.jpg", "id": "id:123"})
        key, = actions(row)
        with patch.object(finder, "build_opener") as opener:
            opener.return_value.open.return_value = io.BytesIO(JPEG)
            response = self.client.get("/thumbnail/" + key)
            req = opener.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url, "https://content.dropboxapi.com/2/files/get_thumbnail_v2")
            self.assertEqual(req.get_method(), "POST")
            self.assertEqual(json.loads(req.get_header("Dropbox-api-arg"))["resource"]["path"], "id:123")
            self.assertEqual((response.data, response.mimetype), (JPEG, "image/jpeg"))
            self.assertEqual(response.headers["Cache-Control"], "no-store")
        with patch.object(finder, "api_json", return_value={"link": DB_LINK}) as api:
            response = self.client.get("/download/" + key)
            api.assert_called_once_with("https://api.dropboxapi.com/2/files/get_temporary_link",
                                        "synthetic-dropbox", {"path": "id:123"}, timeout=10)
            self.assertEqual((response.status_code, response.location, response.data), (302, DB_LINK, b""))
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            self.assertEqual(response.headers["Referrer-Policy"], "no-referrer")

    def test_graph_signed_thumbnail_is_fetched_without_bearer(self):
        page = self.query("onedrive", {"id": "a!b", "name": "sample.png"})
        key, = actions(page)
        with patch.object(finder, "build_opener") as build:
            fetch = build.return_value.open
            fetch.side_effect = [graph_redirect(), io.BytesIO(JPEG), graph_redirect()]
            self.assertEqual(self.client.get("/thumbnail/" + key).data, JPEG)
            response = self.client.get("/download/" + key)
            self.assertEqual((response.status_code, response.location), (302, MS_LINK))
            first, storage, last = [call.args[0] for call in fetch.call_args_list]
            self.assertTrue(first.full_url.endswith("/items/a%21b/thumbnails/0/small/content"))
            self.assertEqual(first.get_header("Authorization"), "Bearer synthetic-onedrive")
            self.assertEqual(storage.full_url, MS_LINK)
            self.assertIsNone(storage.get_header("Authorization"))
            self.assertTrue(last.full_url.endswith("/items/a%21b/content"))
            self.assertIs(build.call_args.args[0], finder.NoRedirects)

    def test_both_video_sources_keep_downloads_after_paging_and_completion(self):
        form = {"csrf": self.csrf, "gb": "5"}
        with patch.object(finder, "api_json", side_effect=[
            dropbox(dict(clip("sample.AVI"), id="id:alpha"), cursor="next"),
            drive(movie("beta", "second.mp4")), dropbox()]):
            first = self.client.post("/videos", data=form)
            final = self.client.post("/videos", data={**form, "scan": finder.active_scan["id"]},
                                     headers={"X-Scan": "page"})
        self.assertIsNone(finder.active_scan)
        for page in (first, final):
            self.assertEqual(len(actions(page)), 2)
            self.assertNotIn(b"/thumbnail/", page.data)
            self.assertNotIn(b"id:alpha", page.data)
            with patch.object(media, "download_url", return_value=MS_LINK) as get:
                for key in actions(page):
                    self.assertEqual(self.client.get("/download/" + key).status_code, 302)
                self.assertEqual({c.args[2] for c in get.call_args_list}, {"id:alpha", "beta"})

    def test_stale_cross_session_expired_and_disconnected_handles(self):
        key, = actions(self.query("dropbox", {"id": "id:sample", "name": "image.tif"}))
        url = "/download/" + key
        other = finder.app.test_client()
        other.get("/")
        with patch.object(media, "download_url") as get:
            self.assertEqual(other.get(url).status_code, 410)
            self.assertEqual(self.client.get(url + "x").status_code, 410)
            self.assertEqual(self.client.get(url, headers={"Sec-Fetch-Site":"cross-site"}).status_code, 410)
            with patch.object(media.time, "monotonic", return_value=time.monotonic() + 901):
                self.assertEqual(self.client.get(url).status_code, 410)
            key, = actions(self.query("dropbox", {"id": "id:sample", "name": "sample.jpg"}))
            with patch.dict(self.grants, {"dropbox": {"value": "new", "expires": time.time()+300}}):
                self.assertEqual(self.client.get("/download/" + key).status_code, 410)
            self.client.post("/disconnect/dropbox", data={"csrf":self.csrf})
            self.assertEqual(self.client.get("/download/" + key).status_code, 410)
            self.assertEqual(self.client.get("/thumbnail/" + key).status_code, 404)
            get.assert_not_called()

    def test_thumbnail_limits_and_private_failures(self):
        key, = actions(self.query("dropbox", {"id": "id:a", "name": "sample.jpg"}))
        with patch.object(finder, "build_opener") as build:
            for data in (b"<svg/>", JPEG + bytes(media.THUMB_LIMIT), b""):
                build.return_value.open.return_value = io.BytesIO(data)
                self.assertEqual(self.client.get("/thumbnail/" + key).status_code, 404)
        with patch.object(finder, "api_json", side_effect=URLError("private-path")):
            response = self.client.get("/download/" + key)
            self.assertEqual(response.status_code, 502)
            self.assertNotIn(b"private-path", response.data)

    def test_no_file_request_on_prefetch_or_expired_grant(self):
        handle, = actions(self.query("onedrive", {"id": "x", "name": "sample.jpg"}))
        with patch.object(finder, "build_opener") as build:
            for headers in ({"Purpose": "prefetch"}, {"Sec-Purpose": "prefetch;prerender"}):
                self.assertEqual(self.client.get("/download/" + handle, headers=headers).status_code, 410)
            self.grants["onedrive"]["expires"] = 0
            self.assertEqual(self.client.get("/thumbnail/" + handle).status_code, 404)
            self.assertEqual(self.client.get("/download/" + handle).status_code, 410)
            build.assert_not_called()

    def test_disconnect_while_resolving_link_does_not_release_it(self):
        handle, = actions(self.query("dropbox", {"id": "id:x", "name": "sample.pdf"}))
        def disconnect(*args, **kwargs):
            self.grants.pop("dropbox")
            return {"link": DB_LINK}
        with patch.object(finder, "api_json", side_effect=disconnect):
            response = self.client.get("/download/" + handle)
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("Location", response.headers)

    def test_link_limit_evicts_oldest_instead_of_using_unbounded_memory(self):
        links = media.ResultLinks()
        rows = [{"file_id": str(i), "name": "sample.jpg"} for i in range(3)]
        with patch.object(media, "MAX_LINKS", 2):
            links.add(rows, "browser")
        self.assertIsNone(links.resolve(rows[0]["handle"], "browser", False))
        self.assertEqual(links.resolve(rows[2]["handle"], "browser", True), "2")

    def test_current_onedrive_hosts_serve_previews_and_downloads(self):
        key, = actions(self.query("onedrive", {"id": "x", "name": "pic.jpg"}))
        for link in ("https://my.microsoftpersonalcontent.com/personal/a/download.aspx?tempauth=t",
                     "https://eastus1-mediap.svc.ms/transform/thumbnail?provider=spo&t=t"):
            with self.subTest(link=link), patch.object(finder, "build_opener") as build:
                fetch = build.return_value.open
                fetch.side_effect = [graph_redirect(link), io.BytesIO(JPEG), graph_redirect(link)]
                self.assertEqual(self.client.get("/thumbnail/" + key).data, JPEG)
                self.assertIsNone(fetch.call_args_list[1].args[0].get_header("Authorization"))
                self.assertEqual(self.client.get("/download/" + key).location, link)
        for link in ("https://microsoftpersonalcontent.com.evil.test/a", "https://evilsvc.ms/a"):
            with self.assertRaises(ValueError):
                media.provider_url("onedrive", link)

    def test_graph_may_return_the_preview_without_a_redirect(self):
        key, = actions(self.query("onedrive", {"id": "x", "name": "pic.jpg"}))
        with patch.object(finder, "build_opener") as build:
            build.return_value.open.side_effect = [io.BytesIO(JPEG)]
            self.assertEqual(self.client.get("/thumbnail/" + key).data, JPEG)
            build.return_value.open.side_effect = [io.BytesIO(b"<html>")]
            self.assertEqual(self.client.get("/thumbnail/" + key).status_code, 404)

    def test_failure_log_names_the_cause_without_private_values(self):
        key, = actions(self.query("onedrive", {"id": "secret-id", "name": "secret.jpg"}))
        denied = HTTPError("https://graph.microsoft.com/secret", 403, "secret", {}, io.BytesIO())
        with patch.object(finder, "build_opener") as build, self.assertLogs("app", "WARNING") as log:
            build.return_value.open.side_effect = [
                graph_redirect("https://secret.files.untrusted.test/secret?sig=secret"), denied]
            self.client.get("/thumbnail/" + key)
            self.client.get("/download/" + key)
        self.assertEqual([r.getMessage() for r in log.records], [
            "File action failed: provider=onedrive action=thumbnail reason=host:untrusted.test",
            "File action failed: provider=onedrive action=download reason=http:403"])
        self.assertTrue(all(r.exc_info is None for r in log.records))

    def test_untrusted_redirects_fail_closed(self):
        for link in ("http://dl.dropboxusercontent.com/a", "https://dl.dropboxusercontent.com.evil.test/x",
                     "https://user@files.1drv.com/a", "https://evil.test\\@files.1drv.com/",
                     "https://files.1drv.com:444/a", "https://files.1drv.com/\r\nbad", None):
            for provider in finder.CLIENTS:
                with self.assertRaises(ValueError):
                    media.provider_url(provider, link)
        key, = actions(self.query("onedrive", {"id": "x", "name": "pic.jpg"}))
        with patch.object(finder, "build_opener") as build:
            fetch = build.return_value.open
            fetch.side_effect = [graph_redirect("https://untrusted.test/secret"), graph_redirect("https://untrusted.test/secret")]
            self.assertEqual(self.client.get("/thumbnail/" + key).status_code, 404)
            self.assertEqual(self.client.get("/download/" + key).status_code, 502)
            self.assertEqual(fetch.call_count, 2)
