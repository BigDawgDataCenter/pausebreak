"""This week's board (data/stream.json "board"): the one schedule the whole site shows.

The rows change every week, so these tests bring their own week instead of checking the real one.
"""
import json
import re
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build  # noqa: E402

ET = ZoneInfo("America/New_York")
RUNDOWN = [{"at": 0, "seg": "Please stand by", "src": "GFX", "note": "x"}, {"at": 65, "seg": "Late", "src": "VTR", "note": "y"}]
WEEK = [
    {"from": "2027-01-04", "time": "18:00", "where": "YouTube", "href": "show:gfd", "title": "Debate", "shows": ["gfd"]},
    {"from": "2027-01-04", "time": "20:00", "minutes": 12, "where": "Twitch", "href": "twitch", "title": "Premiere",
     "line": "First time.", "rundown": RUNDOWN},
    {"from": "2027-01-05", "to": "2027-01-10", "time": "20:30", "minutes": 14, "where": "Twitch", "href": "twitch",
     "title": "Encores", "line": "Again.", "rundown": RUNDOWN},
    {"from": "2027-01-05", "time": "18:00", "where": "YouTube", "href": "mug", "title": "Mug night", "shows": ["top10"]},
    {"where": "Twitch", "href": "twitch", "title": "More soon"},
]


def site_at(when="2027-01-04 12:00", board=None):
    site = build.Site("t3st", now=datetime.fromisoformat(when).replace(tzinfo=ET))
    site.stream["board"] = json.loads(json.dumps(WEEK if board is None else board))
    site.board = site.load_board()
    return site


class BoardTest(unittest.TestCase):
    def test_the_real_board_loads(self):
        self.assertIsInstance(build.Site("t3st").board, list)

    def test_a_row_the_pages_could_not_show_truthfully_stops_the_build(self):
        good = {"from": "2027-01-04", "time": "20:00", "minutes": 12, "where": "Twitch", "href": "twitch", "title": "x"}
        site_at(board=[good])
        for change in ({"title": ""}, {"where": "Kick"}, {"href": "youtube"}, {"href": "show:nope"}, {"shows": ["nope"]},
                       {"from": "Monday"}, {"to": "2027-01-03"}, {"time": "8 PM"}, {"time": None}, {"minutes": 0},
                       {"from": None}):
            with self.subTest(change=change), self.assertRaises(build.BuildError):
                site_at(board=[{**good, **change}])

    def test_days_are_written_from_the_dates(self):
        site = site_at()
        self.assertEqual([site._board_day(b) for b in site.board],
                         ["MON 1/4", "MON 1/4", "TUE–SUN 1/5–1/10", "TUE 1/5", "NEXT"])

    def test_every_row_links_to_where_it_airs(self):
        site = site_at()
        urls = [site._board_url(b) for b in site.board]
        self.assertEqual(urls[0], site.playlist(site.show["gfd"]["playlist"]))
        self.assertEqual(urls[1], site.stream["url"])
        # The Mug Network is on CoffeeZoomer Clips: a row must not send people to the network's own channel
        self.assertEqual(urls[3], site.playlist(site.cfg["block"]["playlist"]))
        for html in (site.lineup(), site.schedule()):
            self.assertNotIn(site.cfg["network"]["youtube"], html)
            self.assertEqual(html.count("data-board="), len(WEEK))

    def test_the_next_twitch_night_follows_the_clock(self):
        for when, title, at in (("2027-01-04 12:00", "Premiere", "Mon, Jan 4 · 8 PM ET"),
                                ("2027-01-04 20:11", "Premiere", "Mon, Jan 4 · 8 PM ET"),
                                ("2027-01-04 20:12", "Encores", "Tue, Jan 5 · 8:30 PM ET"),
                                ("2027-01-05 20:44", "Encores", "Wed, Jan 6 · 8:30 PM ET"),
                                ("2027-01-10 20:43", "Encores", "Sun, Jan 10 · 8:30 PM ET")):
            with self.subTest(when=when):
                item, start = site_at(when).up_next()
                self.assertEqual((item["title"], build.Site.when_text(start)), (title, at))
        self.assertIsNone(site_at("2027-01-10 20:44").up_next())
        self.assertIsNone(site_at(board=[]).up_next())

    def test_a_night_can_run_until_morning(self):
        week = [*WEEK[:3], {**WEEK[2], "from": "2027-01-07", "to": "2027-01-07", "time": "20:45", "minutes": 600, "title": "Fire"}]
        for when, title in (("2027-01-07 20:43", "Encores"), ("2027-01-07 20:44", "Fire"), ("2027-01-08 03:00", "Fire"),
                            ("2027-01-08 06:44", "Fire"), ("2027-01-08 06:45", "Encores")):
            with self.subTest(when=when):
                self.assertEqual(site_at(when, week).up_next()[0]["title"], title)
        self.assertEqual([build.Site.length_text(m) for m in (14, 119, 120, 628, 630)],
                         ["14 MIN", "119 MIN", "2 HOURS", "10 HOURS", "11 HOURS"])

    def test_only_the_next_nights_rundown_shows(self):
        def shown(site):
            return re.findall(r'<ol class="rundown" data-rundown="(\d+)">', site.rundowns())
        self.assertEqual(shown(site_at("2027-01-04 12:00")), ["1"])
        self.assertEqual(shown(site_at("2027-01-06 12:00")), ["2"])
        self.assertEqual(shown(site_at("2027-01-12 12:00")), [])
        self.assertIn('<span class="rundown__at">01:05</span>', site_at().rundowns())

    def test_the_live_page_gets_the_dated_twitch_nights(self):
        data = json.loads(site_at().live_json())
        self.assertEqual([(b["i"], b["title"], b["to"]) for b in data["board"]],
                         [(1, "Premiere", "2027-01-04"), (2, "Encores", "2027-01-10")])
        self.assertTrue(data["next"]["title"] and data["next"]["line"])

    def test_a_twitch_night_lights_every_block_it_names(self):
        seg = {"at": 5, "src": "VTR", "note": "x"}
        week = [WEEK[0], {**WEEK[1], "title": "Steelman Ep 9"},
                {**WEEK[2], "rundown": [{**seg, "seg": "Steelman Ep 9"}, {**seg, "seg": "Happy Accidents"}]}]
        site = site_at(board=week)
        self.assertEqual([site._board_blocks(b) for b in site.board],
                         [["mug_network"], ["steelman"], ["steelman", "happy_accidents"]])

        def pills(when):
            html = site_at(when, week).rack()
            return dict(re.findall(r'data-block="(\w+)".*?data-block-state="[^"]*">([^<]*)<', html))
        self.assertEqual(pills("2027-01-04 12:00"), {"steelman": "MON 1/4 · 8 PM ET", "mug_network": "MON 1/4 · 6 PM ET",
                                                     "happy_accidents": "TUE 1/5 · 8:30 PM ET"})
        self.assertEqual(pills("2027-01-12 12:00"), {b["key"]: b["idle"] for b in site.cfg["rack"]})

    def test_every_block_has_its_pictures_and_somewhere_to_go(self):
        site = build.Site("t3st")
        self.assertIn(site.cfg["block"]["key"], [b["key"] for b in site.cfg["rack"]])
        for b in site.cfg["rack"]:
            with self.subTest(block=b["key"]):
                for width in (480, 800):
                    self.assertTrue((ROOT / "src" / "assets" / "img" / f"block-{b['key']}-{width}.webp").exists())
                if b["href"].startswith("/"):
                    self.assertTrue((ROOT / "src" / b["href"].strip("/") / "index.html").exists())
                else:
                    self.assertTrue(b["href"].startswith("https://"))

    def test_the_code_and_the_copy_never_name_a_week(self):
        """Dates and "tonight" lines belong to the board, or the site goes stale the next morning."""
        for js in (ROOT / "src" / "assets" / "js").glob("*.js"):
            self.assertNotRegex(js.read_text(encoding="utf-8"), r"20\d\d-\d\d-\d\d", js.name)
        for page in (ROOT / "src").rglob("*.html"):
            text = page.read_text(encoding="utf-8")
            self.assertNotRegex(text, r"(?i)(premieres|starts) (tonight|tomorrow)|encore week|\b(ep|episode) \d", page.name)
            self.assertNotRegex(text, r"(?i)(mon|monday) (to|through) (thu|fri|sun)", page.name)

    def test_the_pet_show_stays_off_the_pages(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "site"
            build.build(out, "t3st")
            for f in [*out.rglob("*.html"), *out.rglob("*.js")]:
                self.assertNotRegex(f.read_text(encoding="utf-8"), r"(?i)zelus|sarabella", str(f.relative_to(out)))


if __name__ == "__main__":
    unittest.main()
