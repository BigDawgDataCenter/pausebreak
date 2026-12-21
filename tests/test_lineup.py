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

    def test_the_site_publishes_the_lineup_untouched(self):
        # Master Control reads this file from the site, so it goes out byte for byte
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "site"
            build.build(out, "t3st")
            self.assertEqual((out / "data" / "lineup.json").read_bytes(), build.LINEUP_PATH.read_bytes())


if __name__ == "__main__":
    unittest.main()
