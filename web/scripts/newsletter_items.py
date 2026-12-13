"""Parse a bounded public Substack RSS response. Emit article metadata only."""
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from xml.etree import ElementTree


def scalar(node, tag):
    values = node.findall(tag)
    if len(values) != 1 or len(values[0]):
        return ""
    return (values[0].text or "").strip()


def articles(xml, host, cutoff):
    if len(xml) > 2_000_000 or re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", xml, re.I):
        raise ValueError("Unexpected RSS document")
    root = ElementTree.fromstring(xml)
    if root.tag != "rss" or len(root.findall("channel")) != 1:
        raise ValueError("Expected a single RSS channel")
    channel = root.find("channel")
    origin = "https://" + host
    if channel.findall("link") and scalar(channel, "link") not in (origin, origin + "/"):
        raise ValueError("Wrong publication")
    rows, conflicts = {}, set()
    for item in channel.findall("item"):
        link = scalar(item, "link")
        if not re.fullmatch(re.escape(origin) + r"/p/[a-z0-9][a-z0-9-]{0,255}", link):
            continue
        title = " ".join(scalar(item, "title").split())
        stamp = scalar(item, "pubDate")
        if not title or len(title) > 500 or len(stamp) > 64:
            continue
        try:
            dt = parsedate_to_datetime(stamp)
            if not dt or dt.tzinfo is None:
                continue
            if "," in stamp and stamp.split(",", 1)[0] != ("Mon","Tue","Wed","Thu","Fri","Sat","Sun")[dt.weekday()]:
                continue
            dt = dt.astimezone(timezone.utc)
        except (ValueError, TypeError, OverflowError, IndexError):
            continue
        if not cutoff - timedelta(days=4) < dt <= cutoff:
            continue
        row = {"title": title, "url": link, "at": dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")}
        if link in rows and rows[link] != row:
            conflicts.add(link)
        rows[link] = row
    usable = [row for link, row in rows.items() if link not in conflicts]
    return sorted(usable, key=lambda r: r["at"], reverse=True)[:8]


if __name__ == "__main__":
    host, stamp = sys.argv[1:]
    cutoff = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    result = articles(sys.stdin.buffer.read(2_000_001).decode("utf-8-sig"), host, cutoff)
    print(json.dumps(result))
