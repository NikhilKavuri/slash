from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit, quote
from app.core.config import settings
from app.services.url_policy import public_url


def purchase_link(original_url: str) -> tuple[str, bool, str | None]:
    """Only explicit affiliate configuration can mark a link as monetized."""
    safe = public_url(original_url)
    if not safe:
        raise ValueError("Unsafe purchase URL")
    parsed = urlsplit(safe)
    host = (parsed.hostname or "").lower()
    tag = settings.AMAZON_AFFILIATE_TAG.strip()
    if tag and (host == "amazon.in" or host.endswith(".amazon.in")):
        pairs = [(k, v) for k, v in parse_qsl(parsed.query, keep_blank_values=True) if k != "tag"]
        pairs.append(("tag", tag))
        return urlunsplit(parsed._replace(query=urlencode(pairs))), True, "Amazon Associates"
    template = settings.AFFILIATE_LINKS.get(host)
    if template and template.count("{url}") == 1:
        wrapped = public_url(template.replace("{url}", quote(safe, safe="")))
        if wrapped:
            return wrapped, True, "Configured affiliate partner"
    return safe, False, None
