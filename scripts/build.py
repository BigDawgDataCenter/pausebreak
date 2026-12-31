#!/usr/bin/env python3
"""Build the Pause Break site into a folder GitHub Pages can serve.

    python3 scripts/build.py --out _site --version 1a2b3c4d [--base /pausebreak]

What it does:
- renders every src/*.html page: {{> partial}} includes from src/_partials, then the
  {{PLACEHOLDERS}} that come from data/shows.json and data/episodes.json;
- stamps every asset link with ?v=<version> (GitHub Pages lets browsers keep files for
  ten minutes, so a new version needs a new link);
- writes a Content-Security-Policy per page that allows exactly that page's one inline
  script (the day/night switch, which has to run before the first paint);
- copies everything else from src/ as is, and fails if any {{...}} is left over.

--base is the path the site lives under: empty on its own domain, "/pausebreak" while it
is served from bigdawgdatacenter.github.io/pausebreak/ (the Pages workflow passes it in).

Standard library only.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import html
import json
import re
import shutil
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
PARTIALS = SRC / "_partials"
SHOWS_PATH = ROOT / "data" / "shows.json"
EPISODES_PATH = ROOT / "data" / "episodes.json"
STREAM_PATH = ROOT / "data" / "stream.json"  # the live channel on Twitch, and this week's board
LINEUP_PATH = ROOT / "data" / "lineup.json"  # THE line-up: site schedule, Twitch schedule, Master Control
FAIR_GAME_PATH = ROOT / "data" / "fair-game.json"  # Fair Game: arguments, reactions, verdicts
PLAY_ASSETS = SRC / "assets" / "play"
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")

ARCHIVE_VISIBLE = 12  # rows shown before "Show all"
SHARE_ALT = "The Pause Break logo in clay letters next to a TV on a school cart in a dark server aisle"

FRONT_RE = re.compile(r"\A<!--\n(.*?)\n-->\n", re.S)
INCLUDE_RE = re.compile(r"\{\{>\s*([a-z0-9_-]+)\s*\}\}")
VIDEO_ID_RE = re.compile(r"[A-Za-z0-9_-]{11}")
PLACEHOLDER_RE = re.compile(r"\{\{([A-Z0-9_]+)\}\}")
# If site.js never starts, the page goes back to its plain form: menu links and every archive row on show.
FALLBACK = ('addEventListener("load",function(){var d=document.documentElement;'
            'if(!d.hasAttribute("data-ready"))d.removeAttribute("data-js")});')
RAW = {"MODE_SCRIPT", "DATA", "CSP", "LIVE_DATA", "GAME_DATA"}  # filled in last, never checked for leftover braces

# images: name -> (file stem, widths, intrinsic size of the largest, sizes)
IMAGES = {
    "logo-night": ("logo-night", (700, 1400), (1400, 244), "(max-width: 760px) 100vw, 680px"),
    "logo-day": ("logo-day", (700, 1400), (1400, 244), "(max-width: 760px) 100vw, 640px"),
    "cart": ("cart", (600, 1000), (1000, 1143), "(max-width: 600px) 92vw, 520px"),
    "key-up": ("key-up", (640, 1200), (1200, 900), "(max-width: 640px) 92vw, 560px"),
    "key-down": ("key-down", (640, 1200), (1200, 900), "(max-width: 640px) 92vw, 560px"),
}
CAST_SIZE = {  # intrinsic size of the 440 cut of each cast picture
    "zoom": (440, 369), "barb": (440, 409), "clyde": (440, 467), "strawman": (440, 418),
    "walt": (440, 520), "kernel": (440, 471), "zib": (440, 573),
}


class BuildError(Exception):
    pass


def esc(value) -> str:
    # braces too: a title with {{ }} in it must read as typed, not as one of our placeholders
    return html.escape(str(value), quote=True).replace("{", "&#123;").replace("}", "&#125;")


def load_lineup(path: Path = LINEUP_PATH) -> dict:
    """Reads and checks data/lineup.json. Every rule here is one the Twitch schedule also needs."""
    try:
        lu = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise BuildError(f"data/lineup.json: {exc}")
    try:
        ZoneInfo(lu["tz"])
    except Exception:
        raise BuildError("data/lineup.json: tz must be an IANA zone like America/New_York")
    shows = {}
    for sh in lu.get("shows", []):
        if not re.fullmatch(r"[a-z0-9_]+", str(sh.get("key", ""))) or not sh.get("name"):
            raise BuildError(f"data/lineup.json: every show needs a key (a-z, 0-9, _) and a name: {sh}")
        if len(sh.get("title", "")) > 140:
            raise BuildError(f"data/lineup.json: {sh['key']} title is over Twitch's 140 characters")
        shows[sh["key"]] = sh
    taken = []
    for sl in lu.get("slots", []):
        if sl.get("show") not in shows:
            raise BuildError(f"data/lineup.json: slot for unknown show {sl.get('show')!r}")
        if sl.get("day") not in DAYS or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(sl.get("time", ""))):
            raise BuildError(f"data/lineup.json: slot {sl} needs day mon..sun and time HH:MM")
        mins = int(sl.get("minutes", 0))
        if not 30 <= mins <= 1380:
            raise BuildError(f"data/lineup.json: slot {sl} minutes must be 30 to 1380 (Twitch's limits)")
        h, m = map(int, sl["time"].split(":"))
        start = DAYS.index(sl["day"]) * 1440 + h * 60 + m
        for a, b in taken:  # minutes of the week; a slot may run past Sunday midnight
            for shift in (-10080, 0, 10080):
                if start < b + shift and a + shift < start + mins:
                    raise BuildError(f"data/lineup.json: slot {sl} overlaps another slot (Twitch refuses overlaps)")
        taken.append((start, start + mins))
    for ep in lu.get("episodes", []):
        if ep.get("show") not in shows or not ep.get("file") or not re.fullmatch(r"[A-Za-z0-9._-]+\.mp4", ep["file"]):
            raise BuildError(f"data/lineup.json: episode {ep} needs a known show and a plain .mp4 file name")
        if ep.get("premiere") is not None:
            try:
                datetime.fromisoformat(ep["premiere"])
            except ValueError:
                raise BuildError(f"data/lineup.json: episode {ep['file']} premiere must be YYYY-MM-DD or null")
    return lu


# The keys that came loose: picture, its size, what it says, the note under it, and where it goes (a path, or a name in "network", or "twitch").
LOOSE_KEYS = {
    "left": [
        ("home", (318, 256), "Home", "Pause Break", "/"),
        ("youtube", (434, 256), "YouTube", "@PauseBreakTV", "youtube"),
        ("twitch", (381, 256), "Twitch", "@PauseBreakTV", "twitch"),
        ("x", (255, 256), "X", "@PauseBreakTV", "x"),
        ("instagram", (488, 256), "Instagram", "@PauseBreakTV", "instagram"),
    ],
    "right": [
        ("live", (300, 256), "Live", "Master control", "/live/"),
        ("mugs", (336, 256), "Mugs", "The Mug Network", "/mug-network/"),
        ("fair", (309, 256), "Fair Game", "Two minutes, seven cases", "/play/"),
        ("argue", (354, 256), "Argue", "Hand Steelman an argument", "/argue/"),
        ("points", (372, 256), "Points", "The points desk", "/redeem/"),
    ],
}


class Site:
    def __init__(self, version: str, base: str = "", now: datetime | None = None):
        self.v = version
        self.base = base
        self.cfg = json.loads(SHOWS_PATH.read_text(encoding="utf-8"))
        self.stream = json.loads(STREAM_PATH.read_text(encoding="utf-8"))
        archive = json.loads(EPISODES_PATH.read_text(encoding="utf-8"))
        self.tz = ZoneInfo(self.cfg["air"]["tz"])
        self.shows = sorted(self.cfg["shows"], key=lambda s: s["ch"])
        self.show = {s["key"]: s for s in self.shows}
        self.mug_shows = [s for s in self.shows if (s.get("block") or "mug_network") == "mug_network"]
        self.mug_keys = {s["key"] for s in self.mug_shows}
        eps = [e for e in archive["episodes"] if e.get("show") in self.show]
        for e in eps:
            if not VIDEO_ID_RE.fullmatch(str(e.get("id"))):  # it becomes a folder name
                raise BuildError(f"data/episodes.json: {e.get('id')!r} is not a YouTube video id")
            e["_t"] = datetime.fromisoformat(e["published"].replace("Z", "+00:00"))
        self.eps = sorted(eps, key=lambda e: e["_t"], reverse=True)
        self.mug_eps = [e for e in self.eps if e["show"] in self.mug_keys]
        self.latest: dict[str, dict] = {}
        for e in self.eps:
            self.latest.setdefault(e["show"], e)
        if not self.eps:
            raise BuildError("data/episodes.json has no episodes for the shows in data/shows.json")
        if not self.mug_eps:
            raise BuildError("data/episodes.json has no Mug Network episodes")
        self.lineup_cfg = load_lineup()
        self.now = now or datetime.now(self.tz)
        self.board = self.load_board()
        self.fair_game = self.load_fair_game()

    # ---- small helpers ----
    def asset(self, path: str) -> str:
        return f"{self.base}/assets/{path}?v={self.v}"

    def srcset(self, stem: str, widths) -> str:
        return ", ".join(f"{self.asset(f'img/{stem}-{w}.webp')} {w}w" for w in widths)

    def img(self, name: str, cls: str, alt: str, extra: str = "") -> str:
        stem, widths, (w, h), sizes = IMAGES[name]
        return (f'<img class="{cls}" src="{self.asset(f"img/{stem}-{widths[-1]}.webp")}" '
                f'srcset="{self.srcset(stem, widths)}" sizes="{sizes}" width="{w}" height="{h}" '
                f'alt="{esc(alt)}" loading="lazy" decoding="async"{extra}>')

    def hat(self, mode: str) -> str:
        """The P's Santa hat, drawn on the logo's own grid so it sits right at any size. site.css hides it
        outside the season, and a hidden lazy picture is never downloaded."""
        return (f'<img class="logo__hat" src="{self.asset(f"img/logo-hat-{mode}.webp")}" width="330" height="270" '
                'alt="The P is wearing a small Santa hat." loading="lazy" decoding="async">')

    def preload(self, *names: str) -> list[list[str]]:
        return [[self.srcset(IMAGES[n][0], IMAGES[n][1]), IMAGES[n][3]] for n in names]

    @staticmethod
    def watch(ep: dict) -> str:
        return f"https://www.youtube.com/watch?v={esc(ep['id'])}"

    @staticmethod
    def playlist(pid: str) -> str:
        return f"https://www.youtube.com/playlist?list={esc(pid)}"

    def inc_code(self, ep: dict) -> str:
        return f"INC-{self.show[ep['show']]['code']}-{int(ep.get('ep') or 0):03d}"

    def aired(self, ep: dict, with_year: bool = True) -> str:
        t = ep["_t"].astimezone(self.tz)
        text = f"{t.strftime('%b')} {t.day}"
        return f"{text}, {t.year}" if with_year else text

    def _night_date(self, dt: datetime) -> date:
        local = dt.astimezone(self.tz)
        night = local.date()
        if local.hour < int(self.cfg["air"]["nightEnds"]):
            night -= timedelta(days=1)
        return night

    def _episode_for_row(self, key: str, item: dict) -> dict | None:
        first = date.fromisoformat(item["from"])
        last = date.fromisoformat(item.get("to") or item["from"])
        for ep in self.eps:
            if ep["show"] == key and first <= self._night_date(ep["_t"]) <= last:
                return ep
        return None

    @staticmethod
    def ch(show: dict) -> str:
        return f"CH {show['ch']:02d}"

    # ---- the inline head script and the policy that allows it ----
    def season_script(self) -> str:
        """Marks the page while it is Christmas at the station (the days are in data/shows.json), so the hat and
        the lights go up and come down by themselves, every year. ?season=christmas shows them any day."""
        days = self.cfg["christmas"]
        if not all(re.fullmatch(r"\d\d-\d\d", days.get(k, "")) for k in ("from", "to")):
            raise BuildError('data/shows.json: christmas needs "from" and "to", each a month and a day like 12-15')
        first, last = (int(days[k].replace("-", "")) for k in ("from", "to"))
        return (
            'try{var s=new URLSearchParams(location.search).get("season"),'
            f'n=new Intl.DateTimeFormat("en-US",{{timeZone:{json.dumps(self.cfg["air"]["tz"])},month:"numeric",day:"numeric"}})'
            '.format(new Date()).split("/"),k=n[0]*100+ +n[1];'
            f'if(s?s==="christmas":k>={first}||k<={last})d.setAttribute("data-season","christmas")}}catch(e){{}}'
        )

    def mode_script(self, mode: str, preload: list) -> str:
        season = self.season_script()
        if mode == "night":
            return ('(function(){var d=document.documentElement;d.setAttribute("data-js","");'
                    + season +
                    'var c=document.querySelector(\'meta[name="color-scheme"]\');if(c)c.setAttribute("content","dark")})();')
        air = self.cfg["air"]
        js = (
            '(function(){var d=document.documentElement,m=null;'
            'try{m=new URLSearchParams(location.search).get("mode")}catch(e){}'
            'if(m!=="day"&&m!=="night"){m="night";try{var h=parseInt(new Intl.DateTimeFormat("en-US",'
            '{timeZone:TZ,hourCycle:"h23",hour:"numeric"}).format(new Date()),10)%24;'
            'if(h>=ENDS&&h<HOUR)m="day"}catch(e){}}'
            'd.setAttribute("data-mode",m);d.setAttribute("data-js","");'
            'SEASON'
            'var t=document.querySelector(\'meta[name="theme-color"]\');'
            'if(t)t.setAttribute("content",m==="day"?"#e8dfcb":"#060814");'
            'var c=document.querySelector(\'meta[name="color-scheme"]\');'
            'if(c)c.setAttribute("content",m==="day"?"only light":"dark");'
            'var P=PRELOAD;(P[m]||[]).forEach(function(x){var l=document.createElement("link");'
            'l.rel="preload";l.as="image";l.setAttribute("imagesrcset",x[0]);'
            'l.setAttribute("imagesizes",x[1]);l.setAttribute("fetchpriority","high");'
            'document.head.appendChild(l)})})();'
        )
        return (js.replace("SEASON", season)
                  .replace("TZ", json.dumps(air["tz"]))
                  .replace("ENDS", str(int(air["nightEnds"])))
                  .replace("HOUR", str(int(air["hour"])))
                  .replace("PRELOAD", json.dumps(preload, separators=(",", ":"))))

    @staticmethod
    def csp(script: str, live: bool = False, control: str = "", sockets: bool = False,
            media: bool = False, own_only: bool = False) -> str:
        """live=True is the live page: it may ask decapi.me whether the channel is on air,
        and it may show the Twitch player (only after a press, see assets/js/live.js).
        control is the points server's https origin. Pages that draw the episode list may
        ask it for anything newer. The redeem page, the argument form and the overlay also
        get its wss twin. media=True lets a page play sounds from this site. own_only keeps
        connect-src to this site, for a page that asks nobody else."""
        digest = base64.b64encode(hashlib.sha256(script.encode("utf-8")).digest()).decode("ascii")
        connect = ["'self'"]
        if not own_only:
            if live:
                connect.append("https://decapi.me")
            if control:
                connect.append(control)
                if sockets:
                    connect.append(control.replace("https://", "wss://", 1))
        return "; ".join([
            "default-src 'self'",
            f"script-src 'self' 'sha256-{digest}'",
            "style-src 'self'",
            "img-src 'self' data:",
            "font-src 'self'",
            "connect-src " + " ".join(connect),
            "frame-src 'none'" if own_only else ("frame-src https://www.youtube-nocookie.com https://player.twitch.tv" if live else "frame-src https://www.youtube-nocookie.com"),
            "media-src 'self'" if media else "media-src 'none'",
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
            "manifest-src 'self'",
            "upgrade-insecure-requests",
        ])

    def data_json(self, mug_only: bool = False) -> str:
        keep = ("key", "ch", "code", "name", "host", "line", "playlist")
        shows = self.mug_shows if mug_only else self.shows
        eps = self.mug_eps if mug_only else self.eps
        payload = {
            "v": self.v,
            "base": self.base,
            "air": self.cfg["air"],
            "board": [{"from": b.get("from"), "to": b.get("to"), "time": b.get("time"), "minutes": b.get("minutes"),
                       "where": b["where"], "title": b["title"], "note": b.get("note", ""),
                       "shows": b.get("shows", []), "blocks": self._board_blocks(b), "url": self._board_url(b)}
                      for b in self.board],
            "shows": [{k: s[k] for k in keep} for s in shows],
            "episodes": [{k: e[k] for k in ("id", "show", "ep", "title", "published")} for e in eps],
            "control": self.control(),
        }
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        return text.replace("</", "<\\/").replace("<!--", "<\\!--")

    def control(self) -> str:
        """The points server (control/ in this repo, a Cloudflare Worker): an https origin or empty."""
        c = str(self.stream.get("control") or "").rstrip("/")
        if c and not re.fullmatch(r"https://[a-z0-9.-]+", c):
            raise BuildError("data/stream.json: control must look like https://name.example")
        return c

    # ---- the live channel (data/stream.json) ----
    def live_json(self) -> str:
        s = self.stream
        payload = {
            "channel": s["channel"],
            "display": s["display"],
            "url": s["url"],
            "chat": s["chat"],
            "next": {k: s["next"].get(k, "") for k in ("title", "line")},
            "tz": self.lineup_cfg["tz"],
            "board": [{"i": i, **{k: b.get(k, "") for k in ("from", "to", "time", "minutes", "title", "line")}}
                      for i, b in enumerate(self.board) if b["where"] == "Twitch" and b.get("from")],
        }
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        return text.replace("</", "<\\/").replace("<!--", "<\\!--")

    # ---- this week's board (data/stream.json "board") ----
    def load_board(self) -> list[dict]:
        """The board, checked. A row the pages could not show truthfully stops the build."""
        rows = []
        for item in self.stream.get("board") or []:
            row = f"data/stream.json: board row {item.get('title')!r}"
            if not item.get("title") or item.get("where") not in ("Twitch", "YouTube"):
                raise BuildError(f"{row} needs a title, and where must be Twitch or YouTube")
            unknown = [k for k in item.get("shows", []) if k not in self.show]
            if unknown:
                raise BuildError(f"{row} names unknown shows: {', '.join(unknown)}")
            if not self._board_url(item):
                raise BuildError(f"{row} href must be twitch, mug or show:<key>")
            if not item.get("from"):  # "more soon": no date, so no time either
                if item.get("to") or item.get("time"):
                    raise BuildError(f"{row} has a time but no date")
                rows.append(item)
                continue
            try:
                first, last = date.fromisoformat(item["from"]), date.fromisoformat(item.get("to") or item["from"])
            except ValueError:
                raise BuildError(f"{row} from and to must be YYYY-MM-DD")
            if last < first:
                raise BuildError(f"{row} ends before it starts")
            if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(item.get("time", ""))):
                raise BuildError(f"{row} time must be HH:MM, Eastern")
            if item["where"] == "Twitch" and not 1 <= int(item.get("minutes") or 0) <= 1380:
                raise BuildError(f"{row} is a Twitch night, so it needs minutes")
            rows.append({**item, "to": last.isoformat()})
        return rows

    def load_fair_game(self) -> dict:
        """Reads data/fair-game.json. A missing field would leave a hole in the game, so the build stops."""
        try:
            data = json.loads(FAIR_GAME_PATH.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise BuildError(f"data/fair-game.json: {exc}")
        args = data.get("arguments")
        if not isinstance(args, list) or len(args) < 7:
            raise BuildError("data/fair-game.json: needs at least seven arguments")
        seen = set()
        for item in args:
            ident = str(item.get("id") or "")
            if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", ident) or ident in seen:
                raise BuildError(f"data/fair-game.json: id {ident!r} must be unique and usable as an address")
            seen.add(ident)
            if not item.get("q") or not item.get("ruling"):
                raise BuildError(f"data/fair-game.json: {ident} needs a question and a ruling")
            for side in ("a", "b"):
                block = item.get(side) or {}
                for key in ("side", "best", "limp", "straw", "why"):
                    if not str(block.get(key) or "").strip():
                        raise BuildError(f"data/fair-game.json: {ident}.{side} needs {key}")
        for key in ("limp_says", "straw_says"):
            if not isinstance(data.get(key), list) or not data[key]:
                raise BuildError(f"data/fair-game.json: needs {key}")
        verdicts = data.get("verdicts") or {}
        for host in ("barb", "kernel", "clyde", "zib", "strawman"):
            card = verdicts.get(host) or {}
            if not all(str(card.get(k) or "").strip() for k in ("title", "line", "says")):
                raise BuildError(f"data/fair-game.json: verdict {host} is incomplete")
        return data

    def _play_json(self, name: str) -> dict:
        path = PLAY_ASSETS / name
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise BuildError(f"src/assets/play/{name}: {exc}")

    def game_list(self) -> str:
        """The no-JavaScript page: every question, both best cases, the ruling. Wrong answers stay out."""
        rows = []
        for item in self.fair_game["arguments"]:
            ident = esc(item["id"])
            rows.append(
                f'<article class="fg-case" id="{ident}">'
                f'<h2>{esc(item["q"])}</h2>'
                f'<p><b>{esc(item["a"]["side"])}.</b> {esc(item["a"]["best"])}</p>'
                f'<p><b>{esc(item["b"]["side"])}.</b> {esc(item["b"]["best"])}</p>'
                f'<p class="fg-case__ruling"><b>Barb\'s ruling.</b> {esc(item["ruling"])}</p>'
                f"</article>"
            )
        return "\n".join(rows)

    def game_json(self) -> str:
        pictures = self._play_json("pictures/pictures.json")
        sounds = self._play_json("sound/sounds.json")
        voices = self._play_json("voice/voices.json")
        payload = {
            "v": self.v,
            "base": self.base,
            "tz": str(self.tz),
            "board": [
                {"from": item.get("from"), "to": item.get("to"), "time": item.get("time"),
                 "minutes": item.get("minutes") or 0, "title": item.get("title") or "",
                 "where": item.get("where") or ""}
                for item in self.board
                if item.get("from") and item.get("where") == "Twitch" and "Steelman" in str(item.get("title") or "")
            ],
            "arguments": self.fair_game["arguments"],
            "limp_says": self.fair_game["limp_says"],
            "straw_says": self.fair_game["straw_says"],
            "verdicts": self.fair_game["verdicts"],
            "pictures": pictures,
            "sounds": sounds,
            "voices": voices,
        }
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        return text.replace("</", "<\\/").replace("<!--", "<\\!--")

    def next_steelman_when(self) -> str:
        up = self._coming(lambda item: item.get("where") == "Twitch" and "Steelman" in str(item.get("title") or ""))
        return self.when_text(up[1]) if up else ""

    def _board_url(self, item: dict) -> str:
        kind = str(item.get("href") or "")
        if kind == "twitch":
            return self.stream["url"]
        if kind == "mug":  # Link to the published Mug Network playlist.
            return self.playlist(self.cfg["block"]["playlist"])
        if kind.startswith("show:") and kind[5:] in self.show and self.show[kind[5:]].get("playlist"):
            return self.playlist(self.show[kind[5:]]["playlist"])
        return ""

    @staticmethod
    def _board_day(item: dict) -> str:
        if not item.get("from"):
            return "NEXT"
        first, last = date.fromisoformat(item["from"]), date.fromisoformat(item["to"])
        if first == last:
            return f"{first:%a} {first.month}/{first.day}".upper()
        return f"{first:%a}–{last:%a} {first.month}/{first.day}–{last.month}/{last.day}".upper()

    @staticmethod
    def _hour_et(time: str | None) -> str:
        if not time:
            return ""
        h, m = map(int, time.split(":"))
        hour = f"{h % 12 or 12}" + (f":{m:02d}" if m else "")
        return f"{hour} {'PM' if h >= 12 else 'AM'} ET"

    def _board_blocks(self, item: dict) -> list[str]:
        """The blocks a row is for. A Twitch night carries every block its title or rundown names."""
        if item["where"] == "YouTube":  # every YouTube row is The Mug Network's
            return [self.cfg["block"]["key"]]
        names = [item["title"], *(r["seg"] for r in item.get("rundown", []))]
        return [b["key"] for b in self.cfg["rack"] if any(n.startswith(b["name"]) for n in names)]

    def _coming(self, wanted) -> tuple[dict, datetime] | None:
        """The next night on the board that wanted(row) picks and that is not over yet, as of this build."""
        best = None
        for item in self.board:
            if not item.get("from") or not wanted(item):
                continue
            h, m = map(int, item["time"].split(":"))
            day, last = date.fromisoformat(item["from"]), date.fromisoformat(item["to"])
            while day <= last:
                at = datetime(day.year, day.month, day.day, h, m, tzinfo=self.tz)
                if at + timedelta(minutes=int(item.get("minutes") or 0)) > self.now and (best is None or at < best[1]):
                    best = (item, at)
                day += timedelta(days=1)
        return best

    def up_next(self) -> tuple[dict, datetime] | None:
        """The next Twitch night. live.js checks it again every minute."""
        return self._coming(lambda item: item["where"] == "Twitch")

    def has_dated_board(self) -> bool:
        """Whether any dated row on the board is still left as of this build. 'Soon' rows don't count."""
        night = self._night_date(self.now)
        for item in self.board:
            if not item.get("from"):
                continue
            last = date.fromisoformat(item["to"])
            if item["where"] != "Twitch":
                if night <= last:
                    return True
            else:
                h, m = map(int, item["time"].split(":"))
                end = datetime(last.year, last.month, last.day, h, m, tzinfo=self.tz) + timedelta(minutes=int(item.get("minutes") or 0))
                if self.now < end:
                    return True
        return False

    @staticmethod
    def length_text(minutes: int) -> str:
        """live.js writes it the same way."""
        return f"{minutes} MIN" if minutes < 120 else f"{int(minutes / 60 + .5)} HOURS"

    @staticmethod
    def when_text(at: datetime) -> str:
        return f"{at:%a}, {at:%b} {at.day} · {Site._hour_et(f'{at:%H:%M}')}"

    def schedule(self) -> str:
        """The board as the /live/ page lists it. site.js marks what is tonight, on, out or over."""
        return "\n".join(
            f'<li class="sched__row" data-board="{i}">'
            f'<span class="sched__day">{esc(self._board_day(b))}</span>'
            f'<span class="sched__time">{esc(self._hour_et(b.get("time")) or "Soon")}</span>'
            f'<span class="sched__where">{esc(b["where"])}</span>'
            f'{self._sched_show(b)}'
            f'<span class="sched__note">{"" if b.get("where") == "YouTube" and b.get("shows") and b.get("from") else esc(b.get("note", ""))}</span>'
            f'<span class="sched__tag" data-board-tag></span></li>'
            for i, b in enumerate(self.board))

    def rundowns(self) -> str:
        """One list per Twitch night on the board. Only the next night's shows; live.js moves it along."""
        up = self.up_next()
        lists = []
        for i, item in enumerate(self.board):
            rows = "\n".join(
                f'<li class="rundown__row"><span class="rundown__at">{int(r["at"]) // 60:02d}:{int(r["at"]) % 60:02d}</span>'
                f'<span class="rundown__seg">{esc(r["seg"])}</span>'
                f'<span class="rundown__src">{esc(r["src"])}</span>'
                f'<span class="rundown__note">{esc(r["note"])}</span></li>'
                for r in item.get("rundown", []))
            if rows:
                hidden = "" if up and up[0] is item else " hidden"
                lists.append(f'<ol class="rundown" data-rundown="{i}"{hidden}>\n{rows}\n</ol>')
        return "\n".join(lists)

    def station_log(self) -> str:
        rows = []
        for e in reversed(self.stream.get("log", [])):  # newest first
            d = datetime.fromisoformat(e["date"])
            rows.append(
                f'<li class="slog__row"><span class="slog__code">{esc(e["code"])}</span>'
                f'<time class="slog__date" datetime="{esc(e["date"])}">{d.strftime("%b").upper()} {d.day}</time>'
                f'<span class="slog__text">{esc(e["text"])}</span></li>'
            )
        return "\n".join(rows)

    def vtr_monitor(self) -> str:
        ep = self.eps[0]
        s = self.show[ep["show"]]
        return (
            f'<a class="mon__vtr" href="{self.watch(ep)}" data-play="latest" '
            f'aria-label="Play the newest Pause Break episode: {esc(ep["title"])}, {esc(s["name"])}">'
            f'<img src="{self.asset(f"img/show-{s["key"]}-480.webp")}" width="480" height="270" alt="" '
            f'loading="lazy" decoding="async">'
            f'<span class="mon__ep">{esc(s["name"])} · EP {int(ep.get("ep") or 0)}</span>'
            f'<span class="mon__title">▶ Play {esc(ep["title"])}</span></a>'
        )

    # ---- rendered parts ----
    def guide_static(self) -> str:
        """What the guide shows before the script runs (or without it): the newest episodes."""
        rows = []
        for i, ep in enumerate(self.eps[: int(self.cfg["air"].get("perNight", 2))]):
            s = self.show[ep["show"]]
            rows.append(
                f'<a class="guide__row" href="{self.watch(ep)}" data-play="{esc(ep["id"])}">'
                f'<span class="guide__label">{"NOW" if i == 0 else "NEXT"}</span>'
                f'<span class="guide__show">{esc(s["name"])}</span>'
                f'<span class="guide__tag">LATEST</span>'
                f'<span class="guide__ep">EP {int(ep.get("ep") or 0)} · {esc(ep["title"])}'
                f'<i class="guide__play" aria-hidden="true"></i></span></a>'
            )
        return "\n".join(rows)

    def incidents(self) -> str:
        cards = []
        for s in self.shows:
            ep = self.latest.get(s["key"])
            pic = (f'<img src="{self.asset(f"img/show-{s["key"]}-800.webp")}" '
                   f'srcset="{self.srcset("show-" + s["key"], (480, 800, 1600))}" '
                   f'sizes="(max-width: 600px) 92vw, (max-width: 980px) 46vw, 300px" width="800" height="450" '
                   f'alt="" loading="lazy" decoding="async">')
            if ep:
                link = (f'<a class="inc__play" href="{self.watch(ep)}" data-play="{esc(ep["id"])}" '
                        f'aria-label="{esc(s["name"])}. Play episode {int(ep.get("ep") or 0)}: {esc(ep["title"])}">'
                        f'{esc(s["name"])}</a>')
                code = f"{self.inc_code(ep)} · RECURRING"
                latest = f'<span class="inc__latest">▶ Play Ep {int(ep.get("ep") or 0)} · <b>{esc(ep["title"])}</b></span>'
            else:
                link = f'<a class="inc__play" href="{self.playlist(s["playlist"])}">{esc(s["name"])}</a>'
                code = f"INC-{s['code']}-000 · PENDING"
                latest = '<span class="inc__latest">First episode soon</span>'
            cards.append(
                f'<article class="inc" data-show="{esc(s["key"])}">'
                f'<div class="inc__pic">{pic}<span class="inc__ch">{self.ch(s)}</span>'
                f'<span class="inc__new pill pill--new" data-new-for="{esc(s["key"])}" hidden>NEW</span>'
                f'<span class="inc__osd" aria-hidden="true">PLAY</span></div>'
                f'<div class="inc__body"><p class="inc__code">{code}</p><h3>{link}</h3>'
                f'<p class="inc__line">{esc(s["line"])}</p>'
                f'<div class="inc__meta">{latest}'
                f'<a class="inc__all" href="{self.playlist(s["playlist"])}">All episodes</a></div></div>'
                f'</article>'
            )
        return "\n".join(cards)

    def _lineup_shows(self, item: dict) -> str:
        """YouTube nights name the shows. A name stays plain until that night's episode is in the list."""
        keys = item.get("shows") or []
        if item.get("where") != "YouTube" or not keys or not item.get("from"):
            return (f'<span class="lineup__shows"><a href="{esc(self._board_url(item))}">{esc(item["title"])}</a>'
                    f'<span class="lineup__note">{esc(item.get("note", ""))}</span></span>')
        bits = []
        for key in keys:
            name = esc(self.show[key]["name"])
            ep = self._episode_for_row(key, item)
            if ep:
                bits.append(f'<a class="episode" href="{self.watch(ep)}" data-play="{esc(ep["id"])}">{name}</a>')
            else:
                bits.append(name)
        if len(bits) == 1:
            joined = bits[0]
        else:
            joined = f'{", ".join(bits[:-1])} and {bits[-1]}'
        return f'<span class="lineup__shows">{joined}</span>'

    def _sched_show(self, item: dict) -> str:
        """Same YouTube-night names as the home page schedule. Twitch rows keep their title link."""
        keys = item.get("shows") or []
        if item.get("where") != "YouTube" or not keys or not item.get("from"):
            return f'<a class="sched__show" href="{esc(self._board_url(item))}">{esc(item["title"])}</a>'
        bits = []
        for key in keys:
            name = esc(self.show[key]["name"])
            ep = self._episode_for_row(key, item)
            if ep:
                bits.append(f'<a class="episode" href="{self.watch(ep)}" data-play="{esc(ep["id"])}">{name}</a>')
            else:
                bits.append(name)
        joined = bits[0] if len(bits) == 1 else f'{", ".join(bits[:-1])} and {bits[-1]}'
        return f'<span class="sched__show">{joined}</span>'

    def lineup(self) -> str:
        """The same board on the home page."""
        return "\n".join(
            f'<li data-board="{i}">'
            f'<span class="lineup__day">{esc(self._board_day(b))}</span>'
            f'{self._lineup_shows(b)}'
            f'<span class="lineup__time">{esc(" · ".join(x for x in (self._hour_et(b.get("time")), b["where"]) if x))}</span>'
            f'<span class="lineup__tag" data-board-tag></span></li>'
            for i, b in enumerate(self.board))

    def rack(self) -> str:
        """The blocks on the home page, one slot each. site.js keeps each pill right by the clock."""
        arrow = (PARTIALS / "icon-arrow.html").read_text(encoding="utf-8").strip()
        cards = []
        for slot, b in enumerate(self.cfg["rack"], start=1):
            href = self.base + b["href"] if b["href"].startswith("/") else b["href"]
            up = self._coming(lambda item: b["key"] in self._board_blocks(item))
            state = (f'{up[1]:%a} {up[1].month}/{up[1].day} · {self._hour_et(up[0]["time"])}'.upper() if up else b["idle"])
            also = "".join(f'<a class="block__also" href="{esc(self.base + a["href"] if a["href"].startswith("/") else a["href"])}">{esc(a["text"])}</a>'
                           for a in b.get("also", []))
            cards.append(
                f'<article class="block" data-block="{esc(b["key"])}">'
                f'<div class="block__top"><span class="block__slot">SLOT {slot:02d}</span>'
                f'<span class="pill {"pill--reserved" if up else "pill--off"}" data-block-state="{esc(b["idle"])}">{esc(state)}</span></div>'
                f'<div class="block__pic"><img src="{self.asset(f"img/block-{b["key"]}-800.webp")}" '
                f'srcset="{self.srcset("block-" + b["key"], (480, 800))}" '
                f'sizes="(max-width: 700px) 88vw, (max-width: 1040px) 44vw, 350px" width="800" height="450" '
                f'alt="" loading="lazy" decoding="async"></div>'
                f'<h3><a class="block__link" href="{esc(href)}" aria-label="{esc(b["name"])}: {esc(b["go"])}">{esc(b["name"])}</a></h3>'
                f'<p>{esc(b["line"])}</p>'
                f'<div class="block__foot"><span class="block__go" aria-hidden="true">{esc(b["go"])} {arrow}</span>{also}</div>'
                f'</article>'
            )
        return "\n".join(cards)

    def cast(self) -> str:
        cards = []
        for c in self.cfg.get("cast", []):
            w, h = CAST_SIZE[c["key"]]
            cards.append(
                f'<article class="member"><div class="member__pic">'
                f'<img src="{self.asset(f"img/cast-{c["key"]}-440.webp")}" '
                f'srcset="{self.asset(f"img/cast-{c["key"]}-220.webp")} 220w, {self.asset(f"img/cast-{c["key"]}-440.webp")} 440w" '
                f'sizes="180px" width="{w}" height="{h}" alt="{esc(c["alt"])}" loading="lazy" decoding="async"></div>'
                f'<h3>{esc(c["name"])}</h3><p>{esc(c["role"])}</p>'
                f'<p class="member__status">STATUS: {esc(c["status"])}</p></article>'
            )
        return "\n".join(cards)

    def showrows(self) -> str:
        rows = []
        for s in self.mug_shows:
            ep = self.latest.get(s["key"])
            count = sum(1 for e in self.mug_eps if e["show"] == s["key"])
            pic = (f'<img src="{self.asset(f"img/show-{s["key"]}-480.webp")}" '
                   f'srcset="{self.srcset("show-" + s["key"], (480, 800))}" sizes="144px" width="480" height="270" '
                   f'alt="{esc(s["alt"])}" loading="lazy" decoding="async">')
            if ep:
                latest = f'<span>LATEST: <b>{esc(ep["title"])}</b></span><span>{self.inc_code(ep)} · {self.aired(ep, False)}</span>'
                play = (f'<a class="play-btn" href="{self.watch(ep)}" data-play="{esc(ep["id"])}" '
                        f'aria-label="Play the latest {esc(s["name"])}: {esc(ep["title"])}">Play latest</a>')
            else:
                latest = "<span>First episode soon</span>"
                play = ""
            rows.append(
                f'<article class="showrow" id="show-{esc(s["key"])}">'
                f'<div class="showrow__pic">{pic}<span class="showrow__ch">{self.ch(s)}</span></div>'
                f'<div class="showrow__main"><h3>{esc(s["name"])}</h3><p>{esc(s["line"])}</p></div>'
                f'<div class="showrow__meta"><span>HOST: <b>{esc(s["host"])}</b></span>{latest}'
                f'<span class="showrow__count">{count} episode{"s" if count != 1 else ""} on file · RECURRING</span></div>'
                f'<div class="showrow__act">{play}<a class="small-link" href="{self.playlist(s["playlist"])}">Playlist</a></div>'
                f'</article>'
            )
        return "\n".join(rows)

    def archive_rows(self) -> str:
        rows = []
        for i, ep in enumerate(self.mug_eps):
            s = self.show[ep["show"]]
            extra = ' class="is-extra"' if i >= ARCHIVE_VISIBLE else ""
            rows.append(
                f'<tr{extra}><td class="archive__code">{self.inc_code(ep)}</td>'
                f'<td class="archive__title"><a class="archive__link" href="{self.base}/episodes/{esc(ep["id"])}/">{esc(ep["title"])}</a></td>'
                f'<td class="archive__show">{esc(s["name"])}</td>'
                f'<td class="archive__date"><time datetime="{esc(ep["published"])}">{self.aired(ep)}</time></td>'
                f'<td><a class="play-btn" href="{self.watch(ep)}" data-play="{esc(ep["id"])}" '
                f'aria-label="Play {esc(ep["title"])}, {esc(s["name"])} episode {int(ep.get("ep") or 0)}">Play</a></td></tr>'
            )
        return "\n".join(rows)

    def mug_frame(self) -> str:
        ep = self.mug_eps[0]
        s = self.show[ep["show"]]
        return (
            f'<div class="frame"><img src="{self.asset(f"img/show-{s["key"]}-1600.webp")}" '
            f'srcset="{self.srcset("show-" + s["key"], (800, 1600))}" sizes="(max-width: 980px) 92vw, 620px" '
            f'width="1600" height="900" alt="{esc(s["alt"])}" fetchpriority="high" decoding="async">'
            f'<span class="frame__osd" aria-hidden="true">{self.ch(s)}</span>'
            f'<span class="frame__bug" aria-hidden="true">PAUSE BREAK</span>'
            f'<a class="frame__play" href="{self.watch(ep)}" data-play="{esc(ep["id"])}" '
            f'aria-label="Play the newest episode: {esc(ep["title"])}, {esc(s["name"])} episode {int(ep.get("ep") or 0)}"></a></div>'
            f'<p class="tvline"><span class="tvline__now">NEWEST: <em>{esc(s["name"])}</em> · EP {int(ep.get("ep") or 0)}</span>'
            f'<span class="tvline__ch">{self.ch(s)} · {self.aired(ep, False).upper()}</span></p>'
        )

    # ---- pages ----
    def share(self, meta: dict) -> tuple[str, str]:
        """The 1200x630 picture that shows when somebody shares the page, and its alt text."""
        name = meta.get("share", "share-pausebreak")
        if not (SRC / "assets" / "img" / f"{name}.jpg").is_file():
            raise BuildError(f"{meta.get('path')}: there is no src/assets/img/{name}.jpg (scripts/share-cards.html draws them)")
        return f"/assets/img/{name}.jpg", meta.get("share_alt", SHARE_ALT)

    def loose_keys(self, meta: dict) -> str:
        """The rest of the clay keyboard: the links beside every page, and behind the Fn key on a small screen."""
        net, here = {**self.cfg["network"], "twitch": self.stream["url"]}, meta.get("path", "/")
        out = []
        for side, keys in LOOSE_KEYS.items():
            out.append(f'      <ul class="keys__side keys__side--{side}">')
            for name, (w, h), text, note, href in keys:
                url = self.base + href if href.startswith("/") else net[href]
                now = ' aria-current="page"' if href == here else ""
                out.append(f'        <li><a class="loose loose--{name}" href="{esc(url)}"{now}>'
                           f'<img src="{self.asset(f"img/keys/{name}.webp")}" width="{w}" height="{h}" alt="{esc(text)}" loading="lazy" decoding="async">'
                           f'<span class="loose__note">{esc(note)}</span></a></li>')
            out.append("      </ul>")
        return "\n".join(out)

    def values(self, meta: dict) -> dict[str, str]:
        url = self.cfg["network"]["url"].rstrip("/") + meta.get("path", "/")
        mode = meta.get("mode", "clock")
        preload = {"day": self.preload("logo-day", "key-up"), "night": self.preload("logo-night", "cart")} if meta.get("hero") == "home" else {}
        script = self.mode_script(mode, preload)
        play_page = meta.get("path") == "/play/"
        if meta.get("path") not in ("/overlay/", "/play/"):  # those two have no site.js
            script += FALLBACK
        blk = self.cfg["block"]
        net = self.cfg["network"]
        mug_page = meta.get("path") == "/mug-network/"
        up = self.up_next()
        coming = up[0] if up else self.stream["next"]
        when = self.when_text(up[1]) if up else "Date coming soon"
        steelman = self.next_steelman_when()
        return {
            "V": self.v,
            "BASE": self.base,
            "ROBOTS": '<meta name="robots" content="noindex">\n' if meta.get("noindex") == "yes" else "",
            "TITLE": esc(meta.get("title", "Pause Break")),
            "DESC": esc(meta.get("desc", "")),
            "URL": esc(url),
            "OG_IMAGE": esc(net["url"].rstrip("/") + self.share(meta)[0]),
            "OG_ALT": esc(self.share(meta)[1]),
            "HTML_MODE": "" if mode == "clock" else f' data-mode="{esc(mode)}"',
            "MODE_SCRIPT": script,
            "CSP": self.csp(script, live=meta.get("csp") == "live",
                            control="" if play_page else self.control(),
                            sockets=meta.get("csp") == "control",
                            media=play_page, own_only=play_page),
            "CONTROL": esc(self.control()),
            "DATA": self.data_json(mug_only=mug_page),
            "YOUTUBE": esc(net["youtube"]),
            "X": esc(net["x"]),
            "LOOSE_KEYS": self.loose_keys(meta),
            "KEY_FN": self.asset("img/keys/fn.webp"),
            "INSTAGRAM": esc(net["instagram"]),
            "BLOCK_PLAYLIST": self.playlist(blk["playlist"]),
            "BLOCK_CHANNEL": esc(blk["channelUrl"]),
            "BLOCK_CHANNEL_NAME": esc(blk["channelName"]),
            "PLAY_TONIGHT_HREF": self.watch((self.mug_eps if mug_page else self.eps)[0]),
            "GUIDE": self.guide_static(),
            "INCIDENTS": self.incidents(),
            "LINEUP": self.lineup(),
            "RACK": self.rack(),
            "SLOT_COUNT": str(len(self.cfg["rack"]) + 1),
            "SLOT_FREE": f"SLOT {len(self.cfg['rack']) + 1:02d}",
            "CAST": self.cast(),
            "SHOWROWS": self.showrows(),
            "ARCHIVE_ROWS": self.archive_rows(),
            "ARCHIVE_COUNT": str(len(self.mug_eps)),
            "MUG_FRAME": self.mug_frame(),
            "SHOW_COUNT": str(len(self.mug_shows)),
            "CAST_COUNT": str(len(self.cfg.get("cast", []))),
            "IMG_LOGO_NIGHT": self.img("logo-night", "logo__img", "Pause Break"),
            "IMG_LOGO_DAY": self.img("logo-day", "logo__img", "Pause Break"),
            "HAT_NIGHT": self.hat("night"),
            "HAT_DAY": self.hat("day"),
            "IMG_CART": self.img("cart", "cart__img", "A clay TV and VCR on a school AV cart, parked in a dark server aisle"),
            "IMG_KEY_UP": self.img("key-up", "key__up", ""),
            "IMG_KEY_DOWN": self.img("key-down", "key__down", ""),
            "TWITCH": esc(self.stream["url"]),
            "TWITCH_CHAT": esc(self.stream["chat"]),
            "TWITCH_HANDLE": esc(self.stream["display"]),
            "LIVE_DATA": self.live_json(),
            "NEXT_TITLE": esc(coming["title"]),
            "NEXT_LINE": esc(coming.get("line", "")),
            "NEXT_WHEN": esc(when),
            "NEXT_STEELMAN": esc(steelman or "The next Steelman night goes up on the board first."),
            "GAME": self.game_list(),
            "GAME_DATA": self.game_json(),
            "NEXT_ABOUT": esc(f"ABOUT {self.length_text(up[0]['minutes'])} · {when}" if up else when),
            "NO_RUNDOWN": " hidden" if up and up[0].get("rundown") else "",
            "RUNDOWNS": self.rundowns(),
            "SCHEDULE": self.schedule(),
            "STATION_LOG": self.station_log(),
            "VTR_MONITOR": self.vtr_monitor(),
            "IMG_TESTCARD_KEY": self.img("key-up", "testcard__key", ""),
            "HOME_FLOOR": '  <p class="wrap foot__floor">That\'s it. The rest is floor.</p>\n' if meta.get("path") == "/" else "",
            "HOME_BOARD_LINE": (
                "This week's board. The Mug Network posts each show as soon as it is finished, so a late one still belongs to its night."
                if self.has_dated_board()
                else "We have a time zone. That's as far as we got."
            ),
            "LIVE_BOARD_LINE": (
                "Twitch nights start at 8 PM Eastern. The Mug Network posts on YouTube at 6 PM Eastern, each show as soon as it is finished. Follow on Twitch and it pings you when we start."
                if self.has_dated_board()
                else "We have a time zone. That's as far as we got."
            ),
        }

    def render(self, path: Path) -> str:
        text = path.read_text(encoding="utf-8")
        m = FRONT_RE.match(text)
        if not m:
            raise BuildError(f"{path.relative_to(SRC)}: missing the <!-- front matter --> block")
        meta = {}
        for line in m.group(1).splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip()
        text = text[m.end():]

        def include(match: re.Match) -> str:
            part = PARTIALS / f"{match.group(1)}.html"
            if not part.exists():
                raise BuildError(f"{path.relative_to(SRC)}: no partial named {match.group(1)}")
            return part.read_text(encoding="utf-8").rstrip("\n")

        for _ in range(3):  # partials may include partials
            text = INCLUDE_RE.sub(include, text)
        values = self.values(meta)

        def fill(match: re.Match) -> str:
            key = match.group(1)
            if key not in values:
                raise BuildError(f"{path.relative_to(SRC)}: unknown placeholder {{{{{key}}}}}")
            # script and data may hold braces of their own: put them in after the leftover check
            return f"\x00{key}\x00" if key in RAW else values[key]

        text = PLACEHOLDER_RE.sub(fill, text)
        if "{{" in text or "}}" in text:
            line = text[: text.find("{{") if "{{" in text else text.find("}}")].count("\n") + 1
            raise BuildError(f"{path.relative_to(SRC)}: something is left over near line {line}")
        return re.sub(r"\x00([A-Z_]+)\x00", lambda m: values[m.group(1)], text)

    def _ep_nav_card(self, ep: dict | None, label: str, cls: str) -> str:
        if not ep:
            return f'<div class="ep-nav__card ep-nav__card--empty {cls}" aria-hidden="true"></div>'
        s = self.show[ep["show"]]
        return (
            f'<a class="ep-nav__card {cls}" href="{self.base}/episodes/{esc(ep["id"])}/">'
            f'<span class="ep-nav__dir">{esc(label)}</span>'
            f'<span class="ep-nav__meta">{esc(s["name"])} · EP {int(ep.get("ep") or 0)}</span>'
            f'<span class="ep-nav__title">{esc(ep["title"])}</span></a>'
        )

    def render_episode(self, index: int) -> str:
        ep = self.eps[index]
        s = self.show[ep["show"]]
        ep_num = int(ep.get("ep") or 0)
        aired = self.aired(ep)
        meta = {
            "title": f"{ep['title']} · {s['name']} Ep. {ep_num} · Pause Break",
            "desc": f"{s['name']}, Ep. {ep_num} ({aired}). {s['line']}",
            "path": f"/episodes/{ep['id']}/",
            "mode": "night",
        }
        if (SRC / "assets" / "img" / f"share-{s['key']}.jpg").is_file():  # the show's own picture when a link gets posted
            meta.update(share=f"share-{s['key']}", share_alt=s["alt"])
        text = (PARTIALS / "episode-page.html").read_text(encoding="utf-8")

        def include(match: re.Match) -> str:
            part = PARTIALS / f"{match.group(1)}.html"
            if not part.exists():
                raise BuildError(f"episodes/{ep['id']}: no partial named {match.group(1)}")
            return part.read_text(encoding="utf-8").rstrip("\n")

        for _ in range(3):
            text = INCLUDE_RE.sub(include, text)

        values = self.values(meta)
        prev_ep = self.eps[index + 1] if index + 1 < len(self.eps) else None
        next_ep = self.eps[index - 1] if index - 1 >= 0 else None
        values.update({
            "EP_CODE": esc(self.inc_code(ep)),
            "EP_CH": esc(self.ch(s)),
            "EP_SHOW": esc(s["name"]),
            "EP_HOST_CHIP": "" if s["host"] == s["name"] else f'          <span class="chip">Host: <b>{esc(s["host"])}</b></span>',
            "EP_LINE": esc(s["line"]),
            "EP_NUM": str(ep_num),
            "EP_TITLE": esc(ep["title"]),
            "EP_DATE": esc(aired),
            "EP_ISO": esc(ep["published"]),
            "EP_ID": esc(ep["id"]),
            "EP_WATCH": self.watch(ep),
            "EP_PLAYLIST": self.playlist(s["playlist"]),
            "EP_BACK": "The Mug Network" if (s.get("block") or "mug_network") == "mug_network" else "Pause Break",
            "EP_BACK_HREF": f"{self.base}/mug-network/" if (s.get("block") or "mug_network") == "mug_network" else f"{self.base}/",
            "EP_IMG": (
                f'<img src="{self.asset(f"img/show-{s["key"]}-1600.webp")}" '
                f'srcset="{self.srcset("show-" + s["key"], (800, 1600))}" '
                f'sizes="(max-width: 980px) 94vw, 960px" width="1600" height="900" '
                f'alt="{esc(s["alt"])}" fetchpriority="high" decoding="async">'
            ),
            "EP_PREV": self._ep_nav_card(prev_ep, "Previous episode", "ep-nav__card--prev"),
            "EP_NEXT": self._ep_nav_card(next_ep, "Next episode", "ep-nav__card--next"),
        })

        def fill(match: re.Match) -> str:
            key = match.group(1)
            if key not in values:
                raise BuildError(f"episodes/{ep['id']}: unknown placeholder {{{{{key}}}}}")
            return f"\x00{key}\x00" if key in RAW else values[key]

        text = PLACEHOLDER_RE.sub(fill, text)
        if "{{" in text or "}}" in text:
            line = text[: text.find("{{") if "{{" in text else text.find("}}")].count("\n") + 1
            raise BuildError(f"episodes/{ep['id']}: something is left over near line {line}")
        return re.sub(r"\x00([A-Z_]+)\x00", lambda m: values[m.group(1)], text)


def build(out: Path, version: str, base: str = "") -> list[str]:
    site = Site(version, base)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    written = []
    for path in sorted(SRC.rglob("*")):
        rel = path.relative_to(SRC)
        if rel.parts[0] == "_partials" or path.is_dir():
            continue
        dest = out / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if path.suffix == ".html":
            dest.write_text(site.render(path), encoding="utf-8")
            written.append(str(rel))
        else:
            shutil.copy2(path, dest)
    for i, ep in enumerate(site.eps):
        rel = Path("episodes") / ep["id"] / "index.html"
        dest = out / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(site.render_episode(i), encoding="utf-8")
        written.append(str(rel))
    sitemap = out / "sitemap.xml"
    if sitemap.is_file():
        sm_text = sitemap.read_text(encoding="utf-8")
        net_url = site.cfg["network"]["url"].rstrip("/")
        ep_urls = "\n".join(f"  <url><loc>{esc(net_url)}/episodes/{esc(ep['id'])}/</loc></url>" for ep in site.eps)
        if "</urlset>" in sm_text and ep_urls:
            sitemap.write_text(sm_text.replace("</urlset>", ep_urls + "\n</urlset>"), encoding="utf-8")
    (out / ".nojekyll").write_text("", encoding="utf-8")
    # The line-up, published as is: Master Control on Sappey reads it from here.
    (out / "data").mkdir(exist_ok=True)
    shutil.copy2(LINEUP_PATH, out / "data" / "lineup.json")
    return written


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default="_site", help="output folder (default _site)")
    ap.add_argument("--version", default="dev", help="stamped on every asset link as ?v=")
    ap.add_argument("--base", default="", help='path the site is served under, e.g. /pausebreak (default: none)')
    args = ap.parse_args(argv)
    base = args.base.rstrip("/")
    if base and not re.fullmatch(r"(/[A-Za-z0-9._-]+)+", base):
        print("error: --base must look like /name", file=sys.stderr)
        return 2
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,40}", args.version):
        print("error: --version may only use letters, digits, dot, dash and underscore", file=sys.stderr)
        return 2
    try:
        pages = build((ROOT / args.out) if not Path(args.out).is_absolute() else Path(args.out), args.version, base)
    except BuildError as exc:
        print(f"build failed: {exc}", file=sys.stderr)
        return 1
    print(f"built {len(pages)} pages: {', '.join(pages)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
