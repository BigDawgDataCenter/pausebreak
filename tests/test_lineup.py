"""data/lineup.json: the one line-up behind the site schedule, the Twitch schedule and Master Control."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build  # noqa: E402

BASE = {
    "tz": "America/New_York",
    "shows": [{"key": "steelman", "name": "Steelman", "line": "x"}, {"key": "pets", "name": "Pets"}],
    "slots": [{"show": "steelman", "day": "mon", "time": "20:00", "minutes": 60},
              {"show": "pets", "day": "thu", "time": "20:00", "minutes": 60}],
    "episodes": [],
}


def load(**change):
    lu = json.loads(json.dumps(BASE))
    lu.update(change)
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump(lu, f)
    return build.load_lineup(Path(f.name))


class LineupTest(unittest.TestCase):
    def test_the_real_lineup_loads(self):
        lu = build.load_lineup()
        self.assertTrue(lu["slots"])

    def test_refuses_what_twitch_would_refuse(self):
        bad = [
            {"slots": [{"show": "nope", "day": "mon", "time": "20:00", "minutes": 60}]},
            {"slots": [{"show": "steelman", "day": "monday", "time": "20:00", "minutes": 60}]},
            {"slots": [{"show": "steelman", "day": "mon", "time": "8pm", "minutes": 60}]},
            {"slots": [{"show": "steelman", "day": "mon", "time": "20:00", "minutes": 20}]},
            {"slots": [{"show": "steelman", "day": "mon", "time": "20:00", "minutes": 60},
                       {"show": "pets", "day": "mon", "time": "20:30", "minutes": 60}]},
            {"slots": [{"show": "steelman", "day": "sun", "time": "23:30", "minutes": 60},
                       {"show": "pets", "day": "mon", "time": "00:00", "minutes": 60}]},
            {"episodes": [{"show": "steelman", "file": "../x.mp4"}]},
            {"episodes": [{"show": "steelman", "file": "a.mp4", "premiere": "next week"}]},
            {"tz": "Eastern"},
        ]
        for change in bad:
            with self.subTest(change=change), self.assertRaises(build.BuildError):
                load(**change)

    def test_a_slot_is_coming_soon_until_its_show_has_a_premiere(self):
        lu = load(episodes=[{"show": "steelman", "file": "steelman-ep01.mp4", "premiere": "2026-12-28"},
                            {"show": "pets", "file": "pets-ep01.mp4", "premiere": None}])
        slots = {s["show"]: s for s in build.lineup_slots(lu)}
        self.assertEqual(slots["steelman"]["from"], "2026-12-28")
        self.assertIsNone(slots["pets"]["from"])

    def test_the_site_publishes_the_lineup_and_lists_the_slots(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "site"
            build.build(out, "t3st")
            self.assertEqual(json.loads((out / "data" / "lineup.json").read_text())["tz"], "America/New_York")
            live = (out / "live" / "index.html").read_text(encoding="utf-8")
            self.assertIn('class="sched__row"', live)
            self.assertIn("Steelman Ep 1", live)
            self.assertIn("Encore week", live)
            self.assertIn("The Cloud That Forgot How to Rain", live)
            self.assertIn("The Level Path Dips", live)
            self.assertIn("More Steelman soon", live)
            self.assertIn("Weekly Top 10", live)
            self.assertIn("as their renders land", live)
            self.assertNotIn("Zelus", live)
            self.assertNotIn("Sarabella", live)
            self.assertNotIn("Steelman Mondays", live)
            data = json.loads(live.split('id="pb-live">')[1].split("</script>")[0])
            self.assertEqual(data["tz"], "America/New_York")
            self.assertTrue(data["board"])
            self.assertTrue(all({"name", "day", "time", "minutes", "from"} <= set(s) for s in data["slots"]))
            home = (out / "index.html").read_text(encoding="utf-8")
            self.assertIn("More Steelman soon", home)
            self.assertNotIn("Zelus", home)
            self.assertNotIn("Sarabella", home)


if __name__ == "__main__":
    unittest.main()
