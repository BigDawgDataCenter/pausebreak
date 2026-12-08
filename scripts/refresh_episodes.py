#!/usr/bin/env python3
"""Refresh the Mug Network episode archive from YouTube's public RSS feeds.

Reads data/shows.json, fetches every show playlist, the block's umbrella playlist and
the channel feed, and merges what it finds into data/episodes.json. The weekly lineup is
the plan in data/shows.json; the site reads what actually aired from this archive.

Standard library only. It never fails the deploy: when YouTube does not answer, the
archive stays as it was. The file only changes when an episode changes,
so the hourly run does not make empty commits.

    python3 scripts/refresh_episodes.py            # fetch and write
    python3 scripts/refresh_episodes.py --dry-run  # fetch and print, write nothing
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHOWS_PATH = ROOT / "data" / "shows.json"
ARCHIVE_PATH = ROOT / "data" / "episodes.json"

NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015"}
FEED_URL = "https://www.youtube.com/feeds/videos.xml?{kind}={id}"
FEED_LIMIT = 15  # YouTube feeds list the newest 15 videos
MAX_DROPS_PER_SHOW = 2  # more than this at once looks like a YouTube hiccup, not a removal
USER_AGENT = "pausebreak-site/1.0 (+https://pausebreak.bigdaddydatacenter.com)"

TITLE_RE = re.compile(
    r"^(?P<title>.+?)\s*\|\s*(?P<show>.+?)(?:,\s*(?:Ep\.?|Episode)\s*(?P<ep>\d+))?\s*$",
    re.IGNORECASE,
)


def warn(msg: str) -> None:
    print(f"warning: {msg}", file=sys.stderr)


def fetch(url: str, tries: int = 3) -> bytes | None:
    last: Exception | None = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=20) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last = exc
            time.sleep(2 * (attempt + 1))
    warn(f"{url} did not answer ({last})")
    return None


def iso_z(value: str) -> str:
    dt = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_feed(xml_bytes: bytes) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    out = []
    for entry in root.findall("a:entry", NS):
        vid = (entry.findtext("yt:videoId", default="", namespaces=NS) or "").strip()
        title = (entry.findtext("a:title", default="", namespaces=NS) or "").strip()
        published = (entry.findtext("a:published", default="", namespaces=NS) or "").strip()
        if vid and published:
            out.append({"id": vid, "yt_title": title, "published": iso_z(published)})
    return out


def match_show(text: str, shows: list[dict]) -> str | None:
    text = text.strip().lower()
    best: tuple[int, str] | None = None
    for show in shows:
        for pattern in show["match"]:
            if text.startswith(pattern) and (best is None or len(pattern) > best[0]):
                best = (len(pattern), show["key"])
    return best[1] if best else None


def parse_title(raw: str, shows: list[dict]) -> tuple[str, str | None, int | None]:
    """'The Red Ridge Bandit | The Morning Brew, Ep. 4' -> ('The Red Ridge Bandit', 'morning_brew', 4)."""
    text = re.sub(r"\s+", " ", raw).strip()
    m = TITLE_RE.match(text)
    if not m:
        return text, None, None
    key = match_show(m.group("show"), shows)
    if key is None:
        return text, None, None
    ep = int(m.group("ep")) if m.group("ep") else None
    return m.group("title").strip(), key, ep


def number_episodes(episodes: list[dict]) -> None:
    """Give an episode number to the ones whose YouTube title has none (count within the show)."""
    by_show: dict[str, list[dict]] = {}
    for ep in episodes:
        by_show.setdefault(ep["show"], []).append(ep)
    for items in by_show.values():
        items.sort(key=lambda e: e["published"])
        for i, ep in enumerate(items, start=1):
            if not ep.get("ep"):
                ep["ep"] = i


def refresh(cfg: dict, archive: dict, fetcher=fetch, now: datetime | None = None) -> tuple[dict, list[str]]:
    now = now or datetime.now(timezone.utc)
    shows = cfg["shows"]
    block = cfg["block"]
    notes: list[str] = []
    by_id = {e["id"]: dict(e) for e in archive.get("episodes", [])}
    found: dict[str, dict] = {}
    feed_state: dict[str, dict] = {}
    answered = 0

    def read(kind: str, fid: str) -> list[dict] | None:
        data = fetcher(FEED_URL.format(kind=kind, id=fid))
        if data is None:
            return None
        try:
            return parse_feed(data)
        except ET.ParseError as exc:
            warn(f"feed {fid} did not parse ({exc})")
            return None

    for show in shows:
        entries = read("playlist_id", show["playlist"])
        if entries is None:
            notes.append(f"{show['key']}: no answer, kept as is")
            continue
        answered += 1
        feed_state[show["key"]] = {
            "full": len(entries) >= FEED_LIMIT,
            "oldest": min((e["published"] for e in entries), default=None),
        }
        for e in entries:
            found.setdefault(e["id"], {**e, "hint": show["key"]})

    for kind, fid in (("playlist_id", block["playlist"]), ("channel_id", block["channelId"])):
        entries = read(kind, fid)
        if entries is None:
            continue
        answered += 1
        for e in entries:
            if e["id"] in found:
                continue
            _title, key, _ep = parse_title(e["yt_title"], shows)
            if key:  # the channel also posts clips; only titles that name a show count
                found[e["id"]] = {**e, "hint": None}

    if answered == 0:
        notes.append("no feed answered: archive unchanged")
        return archive, notes

    for vid, e in found.items():
        title, key, ep = parse_title(e["yt_title"], shows)
        key = key or e["hint"]
        if not key:
            continue
        cur = by_id.get(vid, {})
        cur.update({"id": vid, "show": key, "title": title, "published": e["published"]})
        if ep:
            cur["ep"] = ep
        elif cur.get("show") != key:
            cur.pop("ep", None)
        by_id[vid] = cur

    gone: dict[str, list[str]] = {}
    for vid, cur in by_id.items():
        if vid in found:
            continue
        state = feed_state.get(cur["show"])
        if not state or state["oldest"] is None:
            continue  # that feed did not answer, or came back empty: keep what we had
        aged_out = state["full"] and cur["published"] < state["oldest"]
        if not aged_out:
            gone.setdefault(cur["show"], []).append(vid)
    for key, vids in gone.items():
        if len(vids) > MAX_DROPS_PER_SHOW:
            notes.append(f"{key}: {len(vids)} episodes missing at once, kept them (check the playlist)")
            continue
        for vid in vids:
            notes.append(f"removed {vid} ({by_id[vid].get('title')}): no longer in its playlist")
            del by_id[vid]

    episodes = sorted(by_id.values(), key=lambda e: (e["published"], e["id"]), reverse=True)
    number_episodes(episodes)
    episodes = [
        {"id": e["id"], "show": e["show"], "ep": e["ep"], "title": e["title"], "published": e["published"]}
        for e in episodes
    ]
    result = {"updated": archive.get("updated"), "episodes": episodes}
    if result["episodes"] != archive.get("episodes"):
        result["updated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        notes.append(f"changed: {len(episodes)} episodes")
    else:
        notes.append("no change")
    return result, notes


def dumps(archive: dict) -> str:
    """One episode per line, so the archive's git history reads well."""
    lines = ["{"]
    lines.append(f' "updated": {json.dumps(archive.get("updated"))},')
    lines.append(' "episodes": [')
    eps = archive.get("episodes", [])
    for i, ep in enumerate(eps):
        comma = "," if i < len(eps) - 1 else ""
        lines.append("  " + json.dumps(ep, ensure_ascii=False) + comma)
    lines.append(" ]")
    lines.append("}")
    return "\n".join(lines) + "\n"


def main(argv: list[str]) -> int:
    cfg = json.loads(SHOWS_PATH.read_text(encoding="utf-8"))
    archive = json.loads(ARCHIVE_PATH.read_text(encoding="utf-8")) if ARCHIVE_PATH.exists() else {}
    result, notes = refresh(cfg, archive)
    for note in notes:
        print(note)
    text = dumps(result)
    if "--dry-run" in argv:
        print(text)
        return 0
    if result is not archive and text != (ARCHIVE_PATH.read_text(encoding="utf-8") if ARCHIVE_PATH.exists() else ""):
        ARCHIVE_PATH.write_text(text, encoding="utf-8")
        print(f"wrote {ARCHIVE_PATH.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
