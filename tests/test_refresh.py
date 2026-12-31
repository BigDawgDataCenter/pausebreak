"""Tests for scripts/refresh_episodes.py. Run: python3 -m unittest discover -s tests"""
import json
import sys
import unittest
import xml.sax.saxutils
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import refresh_episodes as r  # noqa: E402

CFG = json.loads((ROOT / "data" / "shows.json").read_text(encoding="utf-8"))
NOW = datetime(2026, 12, 8, 0, 30, tzinfo=timezone.utc)


def feed(entries):
    items = []
    for row in entries:
        vid, title, pub = row[:3]
        href = row[3] if len(row) > 3 else f"https://www.youtube.com/watch?v={vid}"
        items.append(
            f"""<entry><id>yt:video:{vid}</id><yt:videoId>{vid}</yt:videoId>
        <title>{xml.sax.saxutils.escape(title)}</title><link rel="alternate" href="{xml.sax.saxutils.escape(href)}"/>
        <published>{pub}</published></entry>"""
        )
    items = "".join(items)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" '
        'xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">'
        f"<title>x</title>{items}</feed>"
    ).encode()


class FakeYouTube:
    """Answers feed URLs from a dict of id -> entries; missing ids do not answer."""

    def __init__(self, feeds):
        self.feeds = feeds
        self.asked = []

    def __call__(self, url):
        self.asked.append(url)
        fid = url.rsplit("=", 1)[1]
        if fid not in self.feeds:
            return None
        return feed(self.feeds[fid])


def show(key):
    return next(s for s in CFG["shows"] if s["key"] == key)


def empty_feeds():
    feeds = {s["playlist"]: [] for s in CFG["shows"]}
    feeds[CFG["block"]["playlist"]] = []
    feeds[CFG["block"]["channelId"]] = []
    feeds[CFG["own"]["channelId"]] = []
    return feeds


class ParseTitle(unittest.TestCase):
    def test_usual(self):
        self.assertEqual(
            r.parse_title("The Red Ridge Bandit | The Morning Brew, Ep. 4", CFG["shows"]),
            ("The Red Ridge Bandit", "morning_brew", 4),
        )

    def test_episode_word_and_quotes(self):
        self.assertEqual(
            r.parse_title('"Watching people golf" | The Morning Brew, Episode 1', CFG["shows"]),
            ('"Watching people golf"', "morning_brew", 1),
        )

    def test_long_show_names(self):
        self.assertEqual(r.parse_title("I can feel the wifi | Source? with Strawman and Walt, Ep. 3", CFG["shows"])[1], "source")
        self.assertEqual(r.parse_title("Four boxes | Ten Seconds with Barb, Ep. 3", CFG["shows"])[1], "ten_seconds")
        self.assertEqual(r.parse_title("Hi | Weekly Top 10 with Zoom, Ep. 9", CFG["shows"])[1:], ("top10", 9))

    def test_no_episode_number(self):
        self.assertEqual(
            r.parse_title("Earth's leader had a hard week | Report to the Home Planet", CFG["shows"]),
            ("Earth's leader had a hard week", "home_planet", None),
        )

    def test_not_a_show(self):
        self.assertEqual(r.parse_title("Zoom the Mug -  Top 10!", CFG["shows"]), ("Zoom the Mug - Top 10!", None, None))
        self.assertEqual(r.parse_title("Ricky hits a clutch | big moment", CFG["shows"])[1], None)

    def test_steelman_full_episode_title(self):
        self.assertEqual(
            r.parse_steelman("Steelman, Ep. 1: Straws, Carts & a Ship of Planks"),
            ("Straws, Carts & a Ship of Planks", 1),
        )
        self.assertIsNone(r.parse_steelman("Steelman | Argue the other side first (teaser)"))
        self.assertIsNone(r.parse_steelman("Steelman by the Fire: Half an Hour at 3 AM"))


class ParseFeed(unittest.TestCase):
    def test_only_real_video_ids_get_in(self):
        rows = [(v, "x", "2026-12-08T00:00:00+00:00") for v in ("../../index", "short", "-VuJgc1-b6g", "a/b/c/d/e/f")]
        self.assertEqual([e["id"] for e in r.parse_feed(feed(rows))], ["-VuJgc1-b6g"])


class Refresh(unittest.TestCase):
    def test_adds_new_episode_and_numbers_it(self):
        feeds = empty_feeds()
        feeds[show("gfd")["playlist"]] = [
            ("NEW00000001", "A fresh one | Grounds for Debate, Ep. 4", "2026-12-08T23:00:05+00:00"),
        ]
        out, notes = r.refresh(CFG, {"episodes": []}, FakeYouTube(feeds), NOW)
        self.assertEqual(out["episodes"][0], {
            "id": "NEW00000001", "show": "gfd", "ep": 4, "title": "A fresh one", "published": "2026-12-08T23:00:05Z",
        })
        self.assertEqual(out["updated"], "2026-12-08T00:30:00Z")

    def test_title_beats_a_wrong_playlist(self):
        feeds = empty_feeds()
        feeds[show("home_planet")["playlist"]] = [
            ("027uG-9Bpog", "Walt fell in the jar | Grounds for Debate, Ep. 2", "2026-11-24T23:00:00+00:00"),
        ]
        out, _ = r.refresh(CFG, {"episodes": []}, FakeYouTube(feeds), NOW)
        self.assertEqual(out["episodes"][0]["show"], "gfd")

    def test_playlist_names_the_show_when_the_title_cannot(self):
        feeds = empty_feeds()
        feeds[show("top10")["playlist"]] = [("t_-cI-j7yls", "Zoom the Mug -  Top 10!", "2026-11-17T00:24:00+00:00")]
        out, _ = r.refresh(CFG, {"episodes": []}, FakeYouTube(feeds), NOW)
        self.assertEqual(out["episodes"][0]["show"], "top10")
        self.assertEqual(out["episodes"][0]["ep"], 1)

    def test_own_channel_takes_full_steelman_and_listed_happy_accidents(self):
        feeds = empty_feeds()
        feeds[CFG["own"]["channelId"]] = [
            ("shortHA0001", "The cloud that forgot how to rain", "2026-12-27T17:00:06+00:00",
             "https://www.youtube.com/shorts/shortHA0001"),
            ("-VuJgc1-b6g", "Steelman, Ep. 1: Straws, Carts & a Ship of Planks", "2026-12-23T17:00:32+00:00"),
            ("YpVSRHnWXSs", "Steelman by the Fire: Half an Hour at 3 AM", "2026-12-24T20:00:21+00:00"),
            ("8EYfSdjZh5o", "Steelman | Argue the other side first (teaser)", "2026-12-18T02:51:56+00:00"),
            ("cmNrWVaoyao", "The Cloud That Forgot How to Rain", "2026-12-17T12:42:54+00:00"),
            ("qK9EXaFZYRM", "The Level Path Dips", "2026-12-16T00:17:34+00:00"),
            ("L0ULo1l00J8", "The Night a Reindeer Climbed a Dropped Stitch", "2026-12-22T23:00:02+00:00"),
            ("trailer0001", "Meet the Steelman panel | A 3 AM debate show", "2026-12-21T04:25:03+00:00"),
        ]
        out, _ = r.refresh(CFG, {"episodes": []}, FakeYouTube(feeds), NOW)
        got = {e["id"]: e for e in out["episodes"]}
        self.assertEqual(set(got), {"-VuJgc1-b6g", "cmNrWVaoyao", "qK9EXaFZYRM", "L0ULo1l00J8"})
        self.assertEqual(got["-VuJgc1-b6g"]["show"], "steelman")
        self.assertEqual(got["-VuJgc1-b6g"]["ep"], 1)
        self.assertEqual(got["-VuJgc1-b6g"]["title"], "Straws, Carts & a Ship of Planks")
        self.assertEqual(got["cmNrWVaoyao"]["show"], "happy_accidents")
        self.assertEqual(got["L0ULo1l00J8"]["title"], "The Night a Reindeer Climbed a Dropped Stitch")

    def test_steelman_playlist_trailers_stay_out(self):
        feeds = empty_feeds()
        feeds[show("steelman")["playlist"]] = [
            ("-VuJgc1-b6g", "Steelman, Ep. 1: Straws, Carts & a Ship of Planks", "2026-12-23T17:00:32+00:00"),
            ("pk_pYtzUkTM", "Steelman | Meet the panel of a 3 AM debate show", "2026-12-21T04:22:09+00:00"),
            ("HNRZ7HHQgYs", "A scarecrow solves the Ship of Theseus | Steelman", "2026-12-24T15:00:12+00:00",
             "https://www.youtube.com/shorts/HNRZ7HHQgYs"),
        ]
        out, _ = r.refresh(CFG, {"episodes": []}, FakeYouTube(feeds), NOW)
        self.assertEqual([e["id"] for e in out["episodes"]], ["-VuJgc1-b6g"])

    def test_channel_clips_are_ignored(self):
        feeds = empty_feeds()
        feeds[CFG["block"]["channelId"]] = [
            ("CLIP0000001", "Ricky hits the shot of the year", "2026-12-07T20:00:00+00:00"),
            ("NEW00000002", "Brand new | Dead Air with Clyde, Ep. 4", "2026-12-09T23:00:00+00:00"),
        ]
        out, _ = r.refresh(CFG, {"episodes": []}, FakeYouTube(feeds), NOW)
        self.assertEqual([e["id"] for e in out["episodes"]], ["NEW00000002"])

    def test_nothing_answers_keeps_the_archive(self):
        archive = {"updated": "x", "episodes": [{"id": "a", "show": "gfd", "ep": 1, "title": "t", "published": "2026-11-17T13:47:00Z"}]}
        out, notes = r.refresh(CFG, archive, FakeYouTube({}), NOW)
        self.assertIs(out, archive)
        self.assertIn("no feed answered: archive unchanged", notes)

    def test_a_silent_feed_keeps_its_show(self):
        archive = {"episodes": [{"id": "keepme00001", "show": "dead_air", "ep": 1, "title": "t", "published": "2026-11-17T13:49:00Z"}]}
        feeds = empty_feeds()
        del feeds[show("dead_air")["playlist"]]
        out, _ = r.refresh(CFG, archive, FakeYouTube(feeds), NOW)
        self.assertEqual([e["id"] for e in out["episodes"]], ["keepme00001"])

    def test_removed_from_a_short_playlist_is_dropped(self):
        archive = {"episodes": [
            {"id": "gone0000001", "show": "source", "ep": 1, "title": "t", "published": "2026-11-17T13:49:00Z"},
            {"id": "stay0000001", "show": "source", "ep": 2, "title": "u", "published": "2026-11-25T23:00:00Z"},
        ]}
        feeds = empty_feeds()
        feeds[show("source")["playlist"]] = [("stay0000001", "u | Source? with Strawman and Walt, Ep. 2", "2026-11-25T23:00:00+00:00")]
        out, notes = r.refresh(CFG, archive, FakeYouTube(feeds), NOW)
        self.assertEqual([e["id"] for e in out["episodes"]], ["stay0000001"])
        self.assertTrue(any("gone0000001" in n for n in notes))

    def test_an_empty_feed_drops_nothing(self):
        archive = {"episodes": [{"id": "keep0000002", "show": "source", "ep": 1, "title": "t", "published": "2026-11-17T13:49:00Z"}]}
        out, _ = r.refresh(CFG, archive, FakeYouTube(empty_feeds()), NOW)
        self.assertEqual([e["id"] for e in out["episodes"]], ["keep0000002"])

    def test_a_mass_disappearance_drops_nothing(self):
        archive = {"episodes": [
            {"id": f"many{i:07d}", "show": "gfd", "ep": i + 1, "title": "t", "published": f"2026-11-{10 + i}T23:00:00Z"} for i in range(4)
        ]}
        feeds = empty_feeds()
        feeds[show("gfd")["playlist"]] = [("NEW00000009", "x | Grounds for Debate, Ep. 5", "2026-11-30T23:00:00+00:00")]
        out, notes = r.refresh(CFG, archive, FakeYouTube(feeds), NOW)
        self.assertEqual(len(out["episodes"]), 5)
        self.assertTrue(any("missing at once" in n for n in notes))

    def test_aged_out_of_a_full_playlist_is_kept(self):
        archive = {"episodes": [{"id": "old00000001", "show": "gfd", "ep": 1, "title": "old", "published": "2026-01-05T23:00:00Z"}]}
        feeds = empty_feeds()
        feeds[show("gfd")["playlist"]] = [
            (f"NEW{i:08d}", f"Ep {i} | Grounds for Debate, Ep. {i + 1}", f"2026-{3 + i // 4:02d}-{1 + (i % 4) * 7:02d}T23:00:00+00:00")
            for i in range(15)
        ]
        out, _ = r.refresh(CFG, archive, FakeYouTube(feeds), NOW)
        ids = [e["id"] for e in out["episodes"]]
        self.assertIn("old00000001", ids)
        self.assertEqual(len(ids), 16)

    def test_no_change_keeps_updated(self):
        feeds = empty_feeds()
        feeds[show("gfd")["playlist"]] = [("A6wNQUW3-yU", "Strawman broke the whiteboard | Grounds for Debate, Ep. 1", "2026-11-17T13:47:00+00:00")]
        first, _ = r.refresh(CFG, {"episodes": []}, FakeYouTube(feeds), NOW)
        later = datetime(2026, 12, 9, tzinfo=timezone.utc)
        second, notes = r.refresh(CFG, first, FakeYouTube(feeds), later)
        self.assertEqual(second["updated"], first["updated"])
        self.assertIn("no change", notes)

    def test_dumps_round_trips(self):
        archive = json.loads((ROOT / "data" / "episodes.json").read_text(encoding="utf-8"))
        self.assertEqual(json.loads(r.dumps(archive)), archive)


class Archive(unittest.TestCase):
    def test_seeded_archive_is_sane(self):
        archive = json.loads((ROOT / "data" / "episodes.json").read_text(encoding="utf-8"))
        keys = {s["key"] for s in CFG["shows"]}
        ids = [e["id"] for e in archive["episodes"]]
        self.assertEqual(len(ids), len(set(ids)))
        for e in archive["episodes"]:
            self.assertIn(e["show"], keys)
            self.assertGreaterEqual(e["ep"], 1)
            self.assertRegex(e["published"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertEqual(sorted(archive["episodes"], key=lambda e: e["published"], reverse=True), archive["episodes"])


if __name__ == "__main__":
    unittest.main()
