"""Synthetic Flask safety-cap probe. Run one drive per fresh process from root:
   python -m benchmarks.video_scan dropbox   # or onedrive (macOS/Linux)
"""
import argparse
import resource
import sys
import time
from unittest.mock import patch

import app
from discovery import GRAPH, MAX_ENTRIES
from test_discovery import clip, drive, dropbox, movie


def measure(provider):
    client = app.app.test_client()
    client.get("/")
    with client.session_transaction() as session:
        csrf = session["csrf"]
        browser = session["browser"]
    form = {"csrf": csrf, "gb": "5", "format": "mp4", "source": provider}
    app.TOKENS[browser] = {provider: {"value": "synthetic", "expires": time.time() + 3600}}
    pages = 0

    def listing(*args, **kwargs):
        nonlocal pages
        start = pages * 1000
        pages += 1
        count = 1000 if start < MAX_ENTRIES else 1
        names = [f"part-{n}.avi" if n % 100 == 0 else f"photo-{n}.jpg"
                 for n in range(start, start + count)]
        if provider == "dropbox":
            return dropbox(*(clip(n) for n in names), cursor=str(pages) if count > 1 else "")
        # Remove the default video MIME from the test helper for non-video entries.
        return drive(*({**movie(n, n), "file": {}} for n in names),
                     next_page=GRAPH + str(pages) if count > 1 else "")

    started = time.perf_counter()
    with patch.object(app, "api_json", new=listing):
        for i in range(101):
            response = client.post("/videos", data=form, headers={"X-Scan": "page"})
            assert response.status_code == 200
            if i == 0:
                scan = app.active_scan
                form = {"csrf": csrf, "scan": scan["id"]}
    elapsed = time.perf_counter() - started
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    mib = rss / (1024**2 if sys.platform == "darwin" else 1024)
    item = scan["listings"][0]
    assert pages == 101 and item.checked == MAX_ENTRIES and len(item.matches) == 1000
    assert item.status.startswith("Incomplete") and not app.active_scan
    print(f"{provider}: {pages} pages, {item.checked} checked, {len(item.matches)} videos, "
          f"{item.status}, {elapsed:.3f} s, {mib:.2f} MiB peak RSS")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", choices=["dropbox", "onedrive"])
    measure(parser.parse_args().provider)
