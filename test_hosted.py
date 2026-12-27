import base64
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

import app as finder

class HostedTests(unittest.TestCase):
    def setUp(self):
        self.config = patch.multiple(finder, HOSTED=True, HOSTED_HOST="example.test", HOSTED_PASSWORD="x" * 40, create=True)
        self.config.start()
        self.addCleanup(self.config.stop)
        self.client = finder.app.test_client()
        raw = b"owner:" + b"x" * 40
        self.auth = {"Authorization": "Basic " + base64.b64encode(raw).decode()}

    def test_auth_and_host_guard(self):
        base = "https://example.test"
        self.assertEqual(self.client.get("/", base_url=base).status_code, 401)
        self.assertEqual(self.client.get("/", base_url=base, headers={"Authorization": "Bearer wrong"}).status_code, 401)
        wrong = {"Authorization": "Basic " + base64.b64encode(b"owner:wrong").decode()}
        self.assertEqual(self.client.get("/", base_url=base, headers=wrong).status_code, 401)
        self.assertEqual(self.client.get("/", base_url="https://evil.test", headers=self.auth).status_code, 403)
        response = self.client.get("/", base_url=base, headers=self.auth)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(self.client.post("/disconnect/dropbox", base_url=base, headers=self.auth).status_code, 403)

    def test_hosted_config_fails_closed(self):
        env = dict(os.environ, HOSTED_MODE="1", HOSTED_BASE_URL="http://example.test", HOSTED_PASSWORD="x" * 40)
        bad_origin = subprocess.run([sys.executable, "-c", "import app"], env=env, capture_output=True)
        self.assertNotEqual(bad_origin.returncode, 0)
        env["HOSTED_BASE_URL"] = "https://example.test"
        env["HOSTED_PASSWORD"] = "short"
        short_password = subprocess.run([sys.executable, "-c", "import app"], env=env, capture_output=True)
        self.assertNotEqual(short_password.returncode, 0)
        env["HOSTED_PASSWORD"] = "x" * 40
        check = 'import app; assert app.REDIRECTS["dropbox"] == "https://example.test/callback/dropbox"; assert app.app.config["SESSION_COOKIE_SECURE"]'
        good = subprocess.run([sys.executable, "-c", check], env=env, capture_output=True)
        self.assertEqual(good.returncode, 0, good.stderr.decode())
