"""Short-lived result actions and read-only cloud media requests."""
import json
import logging
import re
import secrets
import time
from collections import OrderedDict
from functools import wraps
from http.client import HTTPException
from threading import Lock
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import Request

from discovery import GRAPH

IMAGE_TYPES = frozenset(
    "jpg jpeg jpe png gif bmp webp tif tiff heic heif avif dng nef cr2 cr3 arw raf orf rw2 raw ppm".split()
)
THUMB_LIMIT = 256 * 1024
RESULT_SECONDS = 900
MAX_LINKS = 2048  # per connection; two full keyword pagesets plus video results
MEDIA_ERRORS = (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError)
DROPBOX = "https://api.dropboxapi.com/2/files/"
log = logging.getLogger("app")  # the Flask application logger
THUMBNAIL = "https://content.dropboxapi.com/2/files/get_thumbnail_v2"


class ResultLinks:
    """One bounded registry per OAuth grant. Dropping the grant discards its links."""

    def __init__(self):
        self.lock = Lock()
        self.entries = OrderedDict()

    def add(self, rows, owner):
        with self.lock:
            now = time.monotonic()
            while self.entries and next(iter(self.entries.values()))[0] <= now:
                self.entries.popitem(last=False)
            for row in rows:
                key = row.get("file_id")
                if not isinstance(key, str) or not key or key in (".", ".."):
                    continue
                ext = row["name"].rpartition(".")[2].casefold() if "." in row["name"] else ""
                image = ext in IMAGE_TYPES or row.get("image", False)
                handle = secrets.token_urlsafe(24)
                self.entries[handle] = (now + RESULT_SECONDS, owner, key, image)
                row.update(handle=handle, image=image)
            while len(self.entries) > MAX_LINKS:
                self.entries.popitem(last=False)

    def resolve(self, handle, owner, preview):
        with self.lock:
            entry = self.entries.get(handle)
            if not entry:
                return None
            expires, browser, key, image = entry
            if expires <= time.monotonic():
                del self.entries[handle]
                return None
            if browser == owner and (not preview or image):
                return key


class UnexpectedHost(ValueError):
    """Carries only the registered domain, never the signed link."""


def log_failures(action):
    # Say why a preview or download failed without any ID, path, URL or message.
    def wrap(call):
        @wraps(call)
        def run(provider, *args):
            try:
                return call(provider, *args)
            except MEDIA_ERRORS as error:
                if isinstance(error, UnexpectedHost):
                    reason = "host:" + str(error)
                elif isinstance(error, HTTPError):
                    reason = f"http:{error.code}"
                else:
                    reason = type(error).__name__
                log.warning("File action failed: provider=%s action=%s reason=%s", provider, action, reason)
                raise
        return run
    return wrap


def provider_url(provider, url):
    """Allow only HTTPS provider content hosts, never arbitrary redirects."""
    roots = (("dropboxusercontent.com",) if provider == "dropbox" else
             ("1drv.com", "onedrive.live.com", "storage.live.com", "sharepoint.com",
              "microsoftpersonalcontent.com", "svc.ms"))
    if not isinstance(url, str) or not url.isascii() or re.search(r"[\\\x00-\x20\x7f]", url):
        raise ValueError("Invalid file link")
    parts = urlsplit(url)
    host = parts.netloc.lower()
    if parts.scheme != "https" or not re.fullmatch(r"[a-z0-9.-]+", host):
        raise ValueError("Invalid file link")
    if not any(host == root or host.endswith("." + root) for root in roots):
        raise UnexpectedHost(".".join(host.split(".")[-2:]))
    return url


class DirectContent(Exception):
    """Graph answered with the content itself instead of a redirect."""

    def __init__(self, data):
        super().__init__()
        self.data = data


def graph_location(opener, token, key, suffix, limit=0):
    # Graph returns a signed Location. Never forward the Graph bearer to storage.
    request = Request(GRAPH + "me/drive/items/" + quote(key, safe="") + suffix,
                      headers={"Authorization": "Bearer " + token})
    try:
        with opener.open(request, timeout=10) as response:
            if limit:
                raise DirectContent(response.read(limit + 1))
            raise ValueError("Expected a Graph redirect")
    except HTTPError as error:
        with error:
            if error.code != 302:
                raise
            return provider_url("onedrive", error.headers.get("Location"))


@log_failures("download")
def download_url(provider, token, key, opener, api):
    if provider == "dropbox":
        link = api(DROPBOX + "get_temporary_link", token, {"path": key}, timeout=10)["link"]
        return provider_url(provider, link)
    return graph_location(opener, token, key, "/content")


@log_failures("thumbnail")
def thumbnail(provider, token, key, opener):
    if provider == "dropbox":
        args = {"resource": {".tag": "path", "path": key}, "format": "jpeg", "size": "w128h128"}
        request = Request(THUMBNAIL, method="POST", headers={
            "Authorization": "Bearer " + token, "Dropbox-API-Arg": json.dumps(args)})
    else:
        try:
            location = graph_location(opener, token, key, "/thumbnails/0/small/content", THUMB_LIMIT)
        except DirectContent as content:
            return checked_image(content.data)
        request = Request(location)  # fresh, unauthenticated request; no further redirects
    with opener.open(request, timeout=6) as response:
        return checked_image(response.read(THUMB_LIMIT + 1))


def checked_image(data):
    if len(data) > THUMB_LIMIT:
        raise ValueError("Oversized preview")
    if data.startswith(b"\xff\xd8\xff"):
        return data, "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return data, "image/png"
    raise ValueError("Unsupported preview")
