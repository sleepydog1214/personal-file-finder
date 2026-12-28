"""Single-worker hosted smoke with synthetic traffic on a loopback socket."""
import base64
from http.client import HTTPConnection
import os
import re
import secrets
import socket
import subprocess
import sys
from urllib.parse import urlencode


def smoke():
    password = secrets.token_hex(24)
    marker = "synthetic-do-not-log"
    auth = "Basic " + base64.b64encode(("owner:" + password).encode()).decode()
    env = dict(HOSTED_MODE="1", HOSTED_BASE_URL="https://example.test", HOSTED_PASSWORD=password,
               PATH=os.environ["PATH"], PYTHONNOUSERSITE="1")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        host, port = listener.getsockname()
        # Exercise the fallback format too. The production default disables access logs.
        proc = subprocess.Popen([sys.executable, "-m", "gunicorn", "--workers", "1", "--threads", "4",
                                 "--bind", f"fd://{listener.fileno()}", "--access-logfile", "-", "app:app"],
                                env=env, pass_fds=(listener.fileno(),), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        try:
            listener.close()
            def send(target, expected, *, owner=True, form=None, cookie=""):
                headers = {"Host": "example.test", "X-Forwarded-Proto": "https"}
                if owner:
                    headers["Authorization"] = auth
                if cookie:
                    headers["Cookie"] = cookie
                conn = HTTPConnection(host, port, timeout=8)
                try:
                    if form is None:
                        conn.request("GET", target, headers=headers)
                    else:
                        headers["Content-Type"] = "application/x-www-form-urlencoded"
                        conn.request("POST", target, body=urlencode(form), headers=headers)
                    result = conn.getresponse()
                    body = result.read()
                    assert result.status == expected, (expected, result.status)
                    assert result.getheader("Cache-Control") == "no-store"
                    return body, result.getheader("Set-Cookie", "").split(";", 1)[0]
                finally:
                    conn.close()

            send("/", 401, owner=False)
            page, cookie = send("/", 200)
            csrf = re.search(rb'name="csrf" value="([^"]+)"', page)[1].decode()
            send("/callback/dropbox?code=" + marker + "&state=invalid", 400, cookie=cookie)
            send("/download/" + marker, 410, cookie=cookie)
            send("/search", 403, form={"q": marker}, cookie=cookie)
            body, _ = send("/search", 200, form={"csrf": csrf, "q": marker}, cookie=cookie)
            assert marker.encode() in body
            send("/videos", 200, form={"csrf": csrf, "gb": "5"}, cookie=cookie)
        finally:
            proc.terminate()
            try:
                logs = proc.communicate(timeout=8)[0]
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.communicate()
                raise
        if any(value.encode() in logs for value in (marker, auth, password, csrf, cookie)):
            raise RuntimeError("Sensitive fixture was emitted; logs withheld")
        if b"status=401 duration_us=" not in logs or b"status=200 duration_us=" not in logs:
            raise RuntimeError("Expected status-only access log not observed")
        print("Hosted smoke passed: authentication, CSRF, searches and status-only access logs.")


if __name__ == "__main__":
    smoke()
