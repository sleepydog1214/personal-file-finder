"""Retry policy for read-only video listing calls, never OAuth or file actions."""
from datetime import timezone
from email.utils import parsedate_to_datetime
from http.client import IncompleteRead
import math
import random
import time
from urllib.error import HTTPError, URLError

AUTO_RETRIES = 3


def retry_after(value):
    """Return a minimum delay; malformed hints fall back to local backoff."""
    if not value:
        return 0
    value = value.strip()
    if value.isascii() and value.isdigit():
        # Don't truncate a long provider delay to our shorter retry window.
        digits = value.lstrip("0") or "0"
        return int(digits) if len(digits) <= 10 else math.inf
    try:
        stamp = parsedate_to_datetime(value)
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return max(0, math.ceil(stamp.timestamp() - time.time()))
    except (ValueError, TypeError, OverflowError, OSError, IndexError):
        return 0


def backoff(error, failures):
    """None means terminal. HTTPError is also a URLError and an OSError."""
    minimum = 0
    if isinstance(error, HTTPError):
        if error.code not in (408, 429, 500, 502, 503, 504):
            return None
        minimum = retry_after((error.headers or {}).get("Retry-After"))
    elif isinstance(error, URLError):
        if not isinstance(error.reason, (TimeoutError, ConnectionError)):
            return None
    elif not isinstance(error, (TimeoutError, ConnectionError, IncompleteRead)):
        return None
    return max(minimum, 2 ** (failures + 1) + random.random())
