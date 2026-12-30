from urllib.parse import urlsplit
import os
import re
from threading import Lock, Timer

import math
from http.client import IncompleteRead

import media
from recovery import AUTO_RETRIES, backoff
from discovery import GB, LABELS, SIZE_RANGE_PERCENT, Listing, best_matches
from flask import Flask, Response, render_template, request


class FinderApp(Flask):
    def log_exception(self, exc_info):
        # A provider exception can contain a filename, cursor or signed URL.
        # Log only the static Flask endpoint, never request targets or tracebacks.
        self.logger.error("Request failed: endpoint=%s", request.endpoint or "unknown")


app = FinderApp(__name__)

import base64
import hashlib
import json
import secrets
import time
from urllib.parse import urlencode, quote
from urllib.request import Request, urlopen, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError
from flask import abort, redirect, session, url_for

HOSTED = os.getenv("HOSTED_MODE") == "1"
BASE_URL = os.getenv("HOSTED_BASE_URL", "").rstrip("/") if HOSTED else "http://127.0.0.1:5000"
if HOSTED:
    parts = urlsplit(BASE_URL)
    if (parts.scheme != "https" or not parts.netloc or parts.username or parts.password
            or parts.path or parts.query or parts.fragment):
        raise RuntimeError("HOSTED_BASE_URL must be an HTTPS origin")
    HOSTED_HOST = parts.netloc.lower()
    HOSTED_PASSWORD = os.getenv("HOSTED_PASSWORD", "")
    if len(HOSTED_PASSWORD) < 32 or not HOSTED_PASSWORD.isascii():
        raise RuntimeError("HOSTED_PASSWORD must be a long random ASCII secret")
    app.config.update(SESSION_COOKIE_SECURE=True)

app.secret_key = secrets.token_bytes(32)
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax")
# Cloud grants by opaque browser ID, then provider. The signed cookie carries
# only the ID, never a token. Owner login alone does not share a connection.
TOKENS = {}
# One active search for the single owner. Never put provider cursors in cookies.
# Page lock rejects concurrent submissions. State lock protects grants and
# publication, but is never held across a provider request.
scan_lock = Lock()
state_lock = Lock()
active_scan = None
scan_timer = None
SCAN_IDLE_SECONDS = 900
CLIENTS = {"dropbox": os.getenv("DROPBOX_CLIENT_ID", ""), "onedrive": os.getenv("ONEDRIVE_CLIENT_ID", "")}
REDIRECTS = {p: f"{BASE_URL}/callback/{p}" for p in CLIENTS}
AUTH_URLS = {"dropbox": "https://www.dropbox.com/oauth2/authorize", "onedrive": "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize"}
TOKEN_URLS = {"dropbox": "https://api.dropboxapi.com/oauth2/token", "onedrive": "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"}

@app.before_request
def access_guard():
    if HOSTED:
        if request.host.lower() != HOSTED_HOST:
            abort(403)
        auth = request.authorization
        if (not auth or auth.type.lower() != "basic" or auth.username != "owner"
                or not secrets.compare_digest((auth.password or "").encode(), HOSTED_PASSWORD.encode())):
            return Response("Authentication required", 401, {"WWW-Authenticate": 'Basic realm="Personal File Finder"', "Cache-Control": "no-store"})
    elif request.remote_addr not in ("127.0.0.1", "::1") or request.host.split(":")[0] not in ("localhost", "127.0.0.1"):
        abort(403)
    if request.method == "POST" and (not session.get("csrf") or request.form.get("csrf") != session["csrf"]):
        abort(403)

@app.after_request
def security_headers(response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response

class NoRedirects(HTTPRedirectHandler):
    """Listing and search endpoints must never forward a bearer token."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api_json(url, token, payload=None, *, timeout=20):
    headers = {"Authorization": "Bearer " + token}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode()
    with build_opener(NoRedirects).open(Request(url, data=data, headers=headers), timeout=timeout) as response:
        return json.load(response)

def grants():
    """Live grants of the requesting browser only."""
    return TOKENS.get(session.get("browser"), {})


def store_grant(provider, entry):
    # Browsers that never return cannot disconnect. Drop their expired tokens.
    now = time.time()
    for browser, held in list(TOKENS.items()):
        if all(old["expires"] <= now for old in held.values()):
            del TOKENS[browser]
    TOKENS.setdefault(session["browser"], {})[provider] = entry


def drop_grant(provider):
    held = grants()
    held.pop(provider, None)
    if not held:
        TOKENS.pop(session.get("browser"), None)


def connected(provider):
    entry = grants().get(provider)
    return bool(entry and entry["expires"] > time.time())

@app.post("/connect/<provider>")
def connect(provider):
    if provider not in CLIENTS or not CLIENTS[provider]:
        abort(400)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe(32)
    session["oauth"] = {"provider": provider, "state": state, "verifier": verifier}
    params = {"client_id": CLIENTS[provider], "response_type": "code", "redirect_uri": REDIRECTS[provider], "state": state, "code_challenge": challenge, "code_challenge_method": "S256"}
    if provider == "dropbox":
        params["token_access_type"] = "online"
        params["scope"] = "files.metadata.read"
        if request.form.get("content") == "yes":
            params["scope"] += " files.content.read"
        session["oauth"] = dict(session["oauth"], scope=params["scope"])
    else:
        params["scope"] = "Files.Read User.Read"
        params["response_mode"] = "query"
    return redirect(AUTH_URLS[provider] + "?" + urlencode(params))

@app.get("/callback/<provider>")
def callback(provider):
    pending = session.pop("oauth", {})
    state = request.args.get("state", "")
    if provider not in CLIENTS or pending.get("provider") != provider or not state or not secrets.compare_digest(state, pending.get("state", "")):
        abort(400)
    if not request.args.get("code"):
        session["notice"] = "Connection cancelled or denied."
        return redirect(url_for("index"))
    data = {"grant_type": "authorization_code", "code": request.args["code"], "client_id": CLIENTS[provider], "redirect_uri": REDIRECTS[provider], "code_verifier": pending["verifier"]}
    try:
        req = Request(TOKEN_URLS[provider], data=urlencode(data).encode(), headers={"Content-Type": "application/x-www-form-urlencoded"})
        with urlopen(req, timeout=20) as response:
            token = json.load(response)
        with state_lock:
            clear_own_scan()
            scopes = (token.get("scope", pending.get("scope")) or "").split()
            store_grant(provider, {
                "value": token["access_token"],
                "expires": time.time() + max(0, int(token.get("expires_in", 3600)) - 30),
                "content": provider == "onedrive" or "files.content.read" in scopes,
                "links": media.ResultLinks(),
            })
        session["notice"] = provider.title() + " connected for this session."
    except (HTTPError, URLError, ValueError, KeyError, OSError):
        session["notice"] = "Connection failed. Check app registration and try again."
    return redirect(url_for("index"))

@app.post("/disconnect/<provider>")
def disconnect(provider):
    if provider not in CLIENTS:
        abort(404)
    with state_lock:
        clear_own_scan()
        drop_grant(provider)
    return redirect(url_for("index"))

def search_dropbox(query):
    token = grants()["dropbox"]["value"]
    page = api_json("https://api.dropboxapi.com/2/files/search_v2", token, {"query": query, "options": {"max_results": 100, "filename_only": True}})
    rows = []
    for _ in range(5):
        for match in page.get("matches", []):
            item = match.get("metadata", {}).get("metadata", {})
            if item.get(".tag") == "file":
                rows.append({"source": "Dropbox", "file_id": item.get("id"), "name": item.get("name", ""), "path": item.get("path_display", ""), "modified": item.get("server_modified") or "", "size": item.get("size"), "url": ""})
        if not page.get("has_more") or not page.get("cursor"):
            return rows, False
        if _ < 4:
            page = api_json("https://api.dropboxapi.com/2/files/search/continue_v2", token, {"cursor": page["cursor"]})
    return rows, True

def search_onedrive(query):
    token = grants()["onedrive"]["value"]
    escaped = quote(query.replace("'", "''"), safe="")
    url = "https://graph.microsoft.com/v1.0/me/drive/root/search(q='" + escaped + "')?$top=100"
    rows = []
    for _ in range(5):
        page = api_json(url, token)
        for item in page.get("value", []):
            if "file" in item:
                parent = item.get("parentReference", {}).get("path", "")
                rows.append({"source": "OneDrive", "file_id": item.get("id"),
                             "image": str((item.get("file") or {}).get("mimeType") or "").lower().startswith("image/"),
                             "name": item.get("name", ""), "path": parent + "/" + item.get("name", ""), "modified": item.get("lastModifiedDateTime") or "", "size": item.get("size"), "url": item.get("webUrl", "")})
        url = page.get("@odata.nextLink", "")
        if not url:
            return rows, False
        if not url.startswith("https://graph.microsoft.com/v1.0/"):
            raise ValueError("Unexpected pagination URL")
    return rows, True

@app.after_request
def secure_headers(response):
    # Chromium applies form-action to every redirect after Connect. Personal
    # Microsoft accounts are sent on from login.microsoftonline.com to login.live.com.
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://www.dropbox.com https://login.microsoftonline.com https://login.live.com"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response

@app.get("/")
def index():
    # Old bookmarks must not forward a private query to either provider.
    if request.query_string:
        return redirect(url_for("index"), code=303)
    return keyword_page({})


@app.post("/search")
def search_files():
    return keyword_page(request.form)


def keyword_page(fields):
    session.setdefault("csrf", secrets.token_urlsafe(32))
    session.setdefault("browser", secrets.token_urlsafe(32))
    query = fields.get("q", "").strip()
    extension = fields.get("ext", "").strip().lstrip(".").casefold()
    source = fields.get("source", "all")
    if source not in ("all", "dropbox", "onedrive"):
        source = "all"
    connections = grants().copy()
    errors, rows, truncated = [], [], []
    if len(query) > 200 or len(extension) > 20:
        errors.append("Search terms are too long.")
    elif query:
        for provider, search in (("dropbox", search_dropbox), ("onedrive", search_onedrive)):
            if source not in ("all", provider):
                continue
            if not connected(provider):
                errors.append(provider.title() + " is not connected or its session expired.")
                continue
            try:
                found, more = search(query)
                rows.extend(found)
                if more:
                    truncated.append(provider.title())
            except (HTTPError, URLError, ValueError, KeyError, OSError):
                errors.append(provider.title() + " search failed. Check the connection and permissions, then reconnect.")
    if extension:
        rows = [r for r in rows if r["name"].casefold().endswith("." + extension)]
    prepare_results(rows, connections)
    rows.sort(key=lambda r: (r["name"].casefold(), r["source"], r["path"]))
    return render_template("index.html", query=query, extension=extension, source=source, rows=rows, errors=errors, truncated=truncated, clients=CLIENTS, connected={p: connected(p) for p in CLIENTS}, notice=session.pop("notice", ""))


@app.context_processor
def file_permissions():
    return {"dropbox_content": grants().get("dropbox", {}).get("content", False)}


def prepare_results(rows, connections):
    sanitize_links(rows)
    for provider, label in LABELS.items():
        entry = connections.get(provider)
        if not entry or grants().get(provider) is not entry or not connected(provider):
            continue
        if provider == "dropbox" and not entry.get("content"):
            continue
        links = entry.setdefault("links", media.ResultLinks())
        links.add((r for r in rows if r["source"] == label), session["csrf"])


def result_file(handle, preview):
    owner = session.get("csrf")
    if (owner and request.headers.get("Sec-Fetch-Site", "same-origin") == "same-origin"
            and "prefetch" not in request.headers.get("Sec-Purpose", "")
            and "prefetch" not in request.headers.get("Purpose", "")):
        for provider, entry in grants().copy().items():
            links = entry.get("links")
            if links and entry["expires"] > time.time():
                key = links.resolve(handle, owner, preview)
                if key:
                    return provider, entry, key
    return None


@app.get("/thumbnail/<handle>")
def thumbnail(handle):
    result = result_file(handle, True)
    if result:
        provider, entry, key = result
        try:
            data, mime = media.thumbnail(provider, entry["value"], key, build_opener(NoRedirects))
            if grants().get(provider) is entry and connected(provider):
                return Response(data, mimetype=mime)
        except media.MEDIA_ERRORS:
            pass  # A missing or unsupported preview must not break the row.
    return Response(status=404)


@app.get("/download/<handle>")
def download(handle):
    result = result_file(handle, False)
    if not result:
        return "This result expired. Reconnect if needed and search again.", 410
    provider, entry, key = result
    try:
        link = media.download_url(provider, entry["value"], key, build_opener(NoRedirects), api_json)
        if grants().get(provider) is entry and connected(provider):
            # Empty body: never interpolate a short-lived signed URL into HTML.
            return Response(status=302, headers={"Location": link})
    except media.MEDIA_ERRORS:
        pass
    return "Download unavailable. Check file access, reconnect and search again.", 502


def sanitize_links(rows):
    for row in rows:
        try:
            link = urlsplit(row["url"])
        except ValueError:
            row["url"] = ""
            continue
        host = (link.hostname or "").lower()
        if link.scheme != "https" or not (host == "onedrive.live.com" or host.endswith(".sharepoint.com") or host == "sharepoint.com"):
            row["url"] = ""


def clear_scan():
    global active_scan, scan_timer
    active_scan = None
    if scan_timer:
        scan_timer.cancel()
        scan_timer = None


def clear_own_scan():
    # A connection change in one browser must not stop another browser's search.
    if active_scan and active_scan["owner"] == session["csrf"]:
        clear_scan()


def expire_scan(scan_id, deadline):
    with scan_lock, state_lock:
        if active_scan and active_scan["id"] == scan_id and active_scan["deadline"] == deadline:
            clear_scan()


def scan_page(url, token, payload=None):
    return api_json(url, token, payload, timeout=8)


@app.post("/videos")
def videos():
    if not scan_lock.acquire(blocking=False):
        return "A search is in progress. Try again.", 409
    try:
        return video_results()
    finally:
        scan_lock.release()


def select_scan():
    global active_scan
    continuation = request.form.get("scan")
    if continuation is None:
        if "cancel" in request.form or "retry" in request.form:
            return "Missing search.", 400
        size = request.form.get("gb", "").strip()
        preferred = request.form.get("format", "").strip().lstrip(".").casefold()
        source = request.form.get("source", "all")
        if (not re.fullmatch(r"[0-9]{1,6}(?:[.][0-9]{1,3})?", size)
                or not 0 < float(size) <= 100000
                or (preferred and not re.fullmatch(r"[a-z0-9]{1,12}", preferred))
                or source not in ("all", *LABELS)):
            return "Enter a positive size up to 100000 GB and a valid format and source.", 400
        providers = [p for p in LABELS if source in ("all", p)]
        clear_scan()
        active_scan = {"id": secrets.token_urlsafe(24), "owner": session["csrf"],
                       "gb": size, "target": round(float(size) * GB), "preferred": preferred,
                       "source": source, "listings": [Listing(p) for p in providers]}
    scan = active_scan
    if scan and continuation is not None and time.monotonic() >= scan.get("deadline", 0):
        clear_scan()
        scan = None
    if (not scan or scan["owner"] != session["csrf"]
            or (continuation is not None and continuation != scan["id"])):
        return "Search expired. Start another search.", 409

    actions = [(key, value) for key in ("retry", "cancel") for value in request.form.getlist(key)]
    if actions:
        if len(actions) != 1:
            return "Choose one drive action.", 400
        action, provider = actions[0]
        item = next((x for x in scan["listings"] if x.provider == provider and x.pending), None)
        if not item or (action == "retry" and not item.manual_retry):
            return "Drive action expired. Review search progress.", 409
        if action == "cancel":
            item.discard("Cancelled")
        elif time.monotonic() >= item.retry_at:
            item.manual_retry = False
            item.status = "Searching"
    return scan


def advance_drive(listing, entry, scan):
    # Cooldown follows this connection, even across cancel and a new search.
    listing.retry_at = max(listing.retry_at, entry.get("video_retry_at", 0))
    remaining = listing.retry_at - time.monotonic()
    if remaining >= SCAN_IDLE_SECONDS:
        listing.status = "Incomplete: wait exceeds search lifetime. Try again later."
        return
    if remaining > 0 or listing.status != "Searching":
        return
    try:
        listing.advance(scan_page, entry["value"], scan["target"], scan["preferred"])
    except (URLError, ValueError, KeyError, OSError, TypeError, AttributeError, IncompleteRead) as error:
        delay = backoff(error, listing.failures)
        if delay is None:
            listing.status = "Incomplete: check permissions and reconnect"
            return
        listing.failures += 1
        listing.retry_at = entry["video_retry_at"] = time.monotonic() + delay
        if delay >= SCAN_IDLE_SECONDS:
            listing.status = "Incomplete: wait exceeds search lifetime. Try again later."
        elif listing.failures > AUTO_RETRIES:
            listing.manual_retry = listing.failures == AUTO_RETRIES + 1
            listing.status = ("Incomplete: automatic retries stopped" if listing.manual_retry
                              else "Incomplete: retry failed. Try again later.")


def video_results():
    with state_lock:
        scan = select_scan()
        if not isinstance(scan, dict):
            return scan
        connections = grants().copy()

    # Control requests do not implicitly advance the other drive.
    for listing in scan["listings"]:
        provider = listing.provider
        if "cancel" in request.form or request.form.get("retry", provider) != provider:
            continue
        if active_scan is not scan:
            return "Connections changed. Start another search.", 409
        if listing.pending and provider in connections and connected(provider):
            advance_drive(listing, connections[provider], scan)

    with state_lock:
        if active_scan is not scan:
            return "Connections changed. Start another search.", 409
        for item in scan["listings"]:
            if item.status != "Cancelled" and not connected(item.provider):
                item.discard("Not connected or expired")
        return render_scan(scan, connections)


def render_scan(scan, connections):
    global scan_timer
    rows, count = best_matches(scan["listings"])
    prepare_results(rows, connections)
    now = time.monotonic()
    waits = {item.provider: math.ceil(max(0, item.retry_at - now))
             for item in scan["listings"] if item.pending}
    # Work on ready drives first. No polling when only manual choices remain.
    auto_wait = min((waits[item.provider] for item in scan["listings"]
                     if item.status == "Searching"), default=None)
    more = bool(waits)
    if not more:
        clear_scan()
    else:
        if scan_timer:
            scan_timer.cancel()
        scan["deadline"] = time.monotonic() + SCAN_IDLE_SECONDS
        scan_timer = Timer(SCAN_IDLE_SECONDS, expire_scan, args=(scan["id"], scan["deadline"]))
        scan_timer.daemon = True
        scan_timer.start()
    template = "videos.html" if request.headers.get("X-Scan") == "page" else "index.html"
    return render_template(template, scan=scan, labels=LABELS, more=more, size_range=SIZE_RANGE_PERCENT,
                           waits=waits, auto_wait=auto_wait, rows=rows, count=count,
                           query="", extension="", source=scan["source"], clients=CLIENTS,
                           connected={p: connected(p) for p in CLIENTS})


if __name__ == "__main__":
    # Werkzeug's development access logger includes the full callback URL.
    import logging
    logging.getLogger("werkzeug").disabled = True
    print("Local finder: " + BASE_URL, flush=True)
    app.run(host="127.0.0.1", port=5000, debug=False)
