"""Read-only, incremental video discovery. No media or download URLs are needed."""
from dataclasses import dataclass, field
from urllib.parse import unquote

GRAPH = "https://graph.microsoft.com/v1.0/"
DELTA = GRAPH + "me/drive/root/delta?$select=id,name,parentReference,file,folder,root,deleted,size,lastModifiedDateTime,webUrl"
LIST = "https://api.dropboxapi.com/2/files/list_folder"
FORMATS = frozenset("avi mp4 mov m4v mkv mpg mpeg wmv flv webm 3gp mts m2ts vob ts dv mxf ogv".split())
GB = 1_000_000_000
MAX_ENTRIES = 100_000
RESULT_LIMIT = 100
# A remembered size is rough, but a video far outside this range is noise.
SIZE_RANGE_PERCENT = 25
LABELS = {"dropbox": "Dropbox", "onedrive": "OneDrive"}


def video(name, size, target, preferred, mime=""):
    ext = name.rpartition(".")[2].casefold() if "." in name else ""
    if ext not in FORMATS and not mime.startswith("video/"):
        return None
    if not isinstance(size, int) or size < 0:
        return None
    distance = abs(size - target)
    if distance * 100 > target * SIZE_RANGE_PERCENT:
        return None
    # An exact format match is worth 5% of the target size, not a hard filter.
    bonus = target // 20 if preferred and ext == preferred else 0
    return {"name": name, "size": size, "distance": distance, "rank": distance - bonus,
            "preferred": bool(bonus), "url": "", "modified": ""}


@dataclass
class Listing:
    provider: str
    cursor: str = ""
    checked: int = 0
    status: str = "Searching"
    matches: dict = field(default_factory=dict)
    folders: dict = field(default_factory=dict)

    failures: int = 0
    retry_at: float = 0
    manual_retry: bool = False

    @property
    def pending(self):
        return self.status == "Searching" or self.manual_retry

    def discard(self, status):
        self.matches.clear()
        self.folders.clear()
        self.cursor = ""
        self.status = status
        self.manual_retry = False
        self.retry_at = 0

    def advance(self, api, token, target, preferred):
        if self.provider == "dropbox":
            if self.cursor:
                page = api(LIST + "/continue", token, {"cursor": self.cursor})
            else:
                page = api(LIST, token, {"path": "", "recursive": True, "limit": 1000})
            entries = page["entries"]
            following = page["cursor"] if page["has_more"] else ""
            if page["has_more"] and not following:
                raise ValueError("Missing cursor")
        else:
            page = api(self.cursor or DELTA, token)
            entries = page["value"]
            following = page.get("@odata.nextLink", "")
            if following and not following.startswith(GRAPH):
                raise ValueError("Unexpected Graph pagination URL")
            if not following and not page.get("@odata.deltaLink"):
                raise ValueError("Missing delta completion marker")

        if not isinstance(entries, list) or (following and following == self.cursor):
            raise ValueError("Invalid metadata page")
        for item in entries:
            if self.checked >= MAX_ENTRIES:
                self.status = "Incomplete: safety limit reached"
                return
            self.checked += 1
            if self.provider == "dropbox":
                self.dropbox_item(item, target, preferred)
            else:
                self.onedrive_item(item, target, preferred)
        self.failures = 0
        self.retry_at = 0
        self.cursor = following
        if not following:
            self.status = "Complete"

    def dropbox_item(self, item, target, preferred):
        key = item["path_lower"]
        self.matches.pop(key, None)
        if item[".tag"] == "deleted":
            for child in list(self.matches):
                if child.startswith(key + "/"):
                    del self.matches[child]
        elif item[".tag"] == "file":
            row = video(item["name"], item.get("size"), target, preferred)
            if row:
                row.update(file_id=item.get("id"), path=item.get("path_display") or key, modified=item.get("server_modified", ""))
                self.matches[key] = row

    def onedrive_item(self, item, target, preferred):
        # Graph delta can repeat an ID and omit paths. Last observation wins.
        key = item["id"]
        self.matches.pop(key, None)
        self.folders.pop(key, None)
        if "deleted" in item:
            removed = {key}
            changed = True
            while changed:
                changed = False
                for folder_id, (_, parent) in self.folders.items():
                    if folder_id not in removed and parent in removed:
                        removed.add(folder_id)
                        changed = True
            for match_id, row in list(self.matches.items()):
                if row.get("parent") in removed:
                    del self.matches[match_id]
            for folder_id in removed:
                self.folders.pop(folder_id, None)
            return
        parent = item.get("parentReference") or {}
        if "folder" in item or "root" in item:
            self.folders[key] = ("" if "root" in item else item["name"], parent.get("id"))
        elif "file" in item:
            mime = (item["file"] or {}).get("mimeType", "")
            row = video(item["name"], item.get("size"), target, preferred, mime)
            if row:
                row.update(file_id=key, parent=parent.get("id"), path=unquote(parent.get("path", "").split(":", 1)[-1]),
                           url=item.get("webUrl", ""), modified=item.get("lastModifiedDateTime", ""))
                self.matches[key] = row

    def location(self, row):
        if self.provider == "dropbox":
            return row["path"]
        parent = row["parent"]
        parts = [row["name"]]
        seen = set()
        while parent and parent in self.folders and parent not in seen:
            seen.add(parent)
            name, parent = self.folders[parent]
            if not name:
                return "/" + "/".join(reversed(parts))
            parts.append(name)
        if row["path"]:
            return row["path"].rstrip("/") + "/" + row["name"]
        return "…/" + "/".join(reversed(parts))


def best_matches(listings):
    rows = []
    for listing in listings:
        for item in listing.matches.values():
            rows.append((listing, item))
    rows.sort(key=lambda pair: (pair[1]["rank"], pair[1]["distance"], pair[1]["name"].casefold(),
                                pair[0].provider))
    return [dict(item, source=LABELS[listing.provider], path=listing.location(item))
            for listing, item in rows[:RESULT_LIMIT]], len(rows)
