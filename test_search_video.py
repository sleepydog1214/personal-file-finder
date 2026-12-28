"""Synthetic S0 metadata-only control. Exercise the real alpha scorer, not a copy."""
import unittest

from discovery import GB, Listing, best_matches


class SearchVideoControl(unittest.TestCase):
    def test_wrong_format_and_unknown_part_count(self):
        left, right = Listing("dropbox"), Listing("onedrive")
        # Ten transfers near 5 GB. Three separate AVI parts are closest even
        # after the soft MP4 preference. OneDrive and Dropbox reuse numeric IDs.
        sizes = [4.85, 5.10, 5.40, 4.55, 5.48, 4.49, 5.52, 4.46, 5.57, 4.41]
        wanted = set()
        for n, size in enumerate(sizes + [4.1, 5.95, 2.2, 7, 0.2] * 4):
            extension = "AVI" if n < len(sizes) else "mp4"
            name = f"Clip_{n:02}.{extension}"
            if n < len(sizes):
                wanted.add(name)
            attrs = dict(name=name, size=round(size * GB), id=str(n // 2))
            if n % 2:
                right.onedrive_item(dict(attrs, file={}, parentReference={"path": "/drive/root:/Demo"}),
                                    5 * GB, "mp4")
            else:
                left.dropbox_item({**attrs, ".tag": "file", "path_lower": "/" + name.lower()},
                                  5 * GB, "mp4")
        left.dropbox_item({".tag": "file", "name": "archive.zip", "size": 5 * GB,
                           "path_lower": "/archive.zip"}, 5 * GB, "mp4")
        results, total = best_matches([left, right])
        # 4.1 and 5.95 GB are within 25% of 5 GB; 0.2, 2.2 and 7 GB are not listed.
        self.assertEqual(total, 18)
        self.assertEqual({r["name"] for r in results[:10]}, wanted)
        self.assertEqual({r["name"] for r in results[:3]}, {"Clip_00.AVI", "Clip_01.AVI", "Clip_02.AVI"})
        self.assertEqual({r["source"] for r in results[:5]}, {"Dropbox", "OneDrive"})
