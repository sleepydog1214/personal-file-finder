from urllib.parse import urlsplit
from flask import Response
import os
from pathlib import Path
from flask import Flask, render_template, request

app = Flask(__name__)

import base64
import hashlib
import json
import secrets
import time
from urllib.parse import urlencode, quote
from urllib.request import Request, urlopen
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
TOKENS = {}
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

def api_json(url, token, payload=None):
    headers = {"Authorization": "Bearer " + token}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode()
    with urlopen(Request(url, data=data, headers=headers), timeout=20) as response:
        return json.load(response)

def connected(provider):
    entry = TOKENS.get(provider)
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
        TOKENS[provider] = {"value": token["access_token"], "expires": time.time() + max(0, int(token.get("expires_in", 3600)) - 30)}
        session["notice"] = provider.title() + " connected for this session."
    except (HTTPError, URLError, ValueError, KeyError, OSError):
        session["notice"] = "Connection failed. Check app registration and try again."
    return redirect(url_for("index"))

@app.post("/disconnect/<provider>")
def disconnect(provider):
    if provider not in CLIENTS:
        abort(404)
    TOKENS.pop(provider, None)
    return redirect(url_for("index"))

def search_dropbox(query):
    token = TOKENS["dropbox"]["value"]
    page = api_json("https://api.dropboxapi.com/2/files/search_v2", token, {"query": query, "options": {"max_results": 100, "filename_only": True}})
    rows = []
    for _ in range(5):
        for match in page.get("matches", []):
            item = match.get("metadata", {}).get("metadata", {})
            if item.get(".tag") == "file":
                rows.append({"source": "Dropbox", "name": item.get("name", ""), "path": item.get("path_display", ""), "modified": item.get("server_modified", ""), "size": item.get("size"), "url": ""})
        if not page.get("has_more") or not page.get("cursor"):
            return rows, False
        if _ < 4:
            page = api_json("https://api.dropboxapi.com/2/files/search/continue_v2", token, {"cursor": page["cursor"]})
    return rows, True

def search_onedrive(query):
    token = TOKENS["onedrive"]["value"]
    escaped = quote(query.replace("'", "''"), safe="")
    url = "https://graph.microsoft.com/v1.0/me/drive/root/search(q='" + escaped + "')?$top=100"
    rows = []
    for _ in range(5):
        page = api_json(url, token)
        for item in page.get("value", []):
            if "file" in item:
                parent = item.get("parentReference", {}).get("path", "")
                rows.append({"source": "OneDrive", "name": item.get("name", ""), "path": parent + "/" + item.get("name", ""), "modified": item.get("lastModifiedDateTime", ""), "size": item.get("size"), "url": item.get("webUrl", "")})
        url = page.get("@odata.nextLink", "")
        if not url:
            return rows, False
        if not url.startswith("https://graph.microsoft.com/v1.0/"):
            raise ValueError("Unexpected pagination URL")
    return rows, True

from urllib.parse import urlsplit

@app.after_request
def secure_headers(response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://www.dropbox.com https://login.microsoftonline.com"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response

@app.get("/")
def index():
    session.setdefault("csrf", secrets.token_urlsafe(32))
    query = request.args.get("q", "").strip()
    extension = request.args.get("ext", "").strip().lstrip(".").casefold()
    source = request.args.get("source", "all")
    if source not in ("all", "dropbox", "onedrive"):
        source = "all"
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
    for row in rows:
        link = urlsplit(row["url"])
        host = (link.hostname or "").lower()
        if link.scheme != "https" or not (host == "onedrive.live.com" or host.endswith(".sharepoint.com") or host == "sharepoint.com"):
            row["url"] = ""
    rows.sort(key=lambda r: (r["name"].casefold(), r["source"], r["path"]))
    return render_template("index.html", query=query, extension=extension, source=source, rows=rows, errors=errors, truncated=truncated, clients=CLIENTS, connected={p: connected(p) for p in CLIENTS}, notice=session.pop("notice", ""))

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)

