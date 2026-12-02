"""URL safety, not product recognition. No retailer/ID extraction rules."""
import ipaddress
from urllib.parse import urlsplit, urlunsplit


def public_url(value: str) -> str | None:
    try:
        if any(ord(c) < 33 for c in value) or "\\" in value:
            return None
        parts = urlsplit(value)
        host = (parts.hostname or "").lower().rstrip(".")
        if parts.scheme not in ("https", "http") or not host or parts.username or parts.password:
            return None
        if parts.port not in (None, 80, 443):
            return None
        if "." not in host or host.endswith((".localhost", ".local", ".internal", ".test", ".invalid")):
            return None
        try:
            # IP literal URLs are unnecessary for retail research, even public IPs.
            ipaddress.ip_address(host)
            return None
        except ValueError:
            pass
        if all(c.isdigit() or c == "." for c in host):
            return None
        return urlunsplit((parts.scheme, parts.netloc, parts.path, parts.query, ""))
    except (ValueError, TypeError):
        return None
