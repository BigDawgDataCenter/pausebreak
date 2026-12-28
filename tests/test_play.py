"""Tests for Fair Game (/play/). Run: python3 -m unittest discover -s tests"""
import html
import json
import re
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(ROOT / "scripts"))
import build  # noqa: E402

PLAY = ROOT / "src" / "assets" / "play"
WORDS = json.loads((ROOT / "data" / "fair-game.json").read_text(encoding="utf-8"))
VOICES = json.loads((PLAY / "voice" / "voices.json").read_text(encoding="utf-8"))
PICS = json.loads((PLAY / "pictures" / "pictures.json").read_text(encoding="utf-8"))
SOUNDS = json.loads((PLAY / "sound" / "sounds.json").read_text(encoding="utf-8"))
HOSTS = ("barb", "kernel", "clyde", "zib", "strawman")
ID_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


class PlayTest(unittest.TestCase):
    def built(self, base=""):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        out = Path(tmp.name) / "site"
        build.build(out, "t3st", base)
        return out

    def test_every_argument_is_complete_and_ids_are_addresses(self):
        seen = set()
        self.assertGreaterEqual(len(WORDS["arguments"]), 7)
        for item in WORDS["arguments"]:
            ident = item["id"]
            self.assertRegex(ident, rf"^{ID_RE.pattern}$")
            self.assertNotIn(ident, seen)
            seen.add(ident)
            self.assertTrue(item["q"] and item["ruling"])
            for side in ("a", "b"):
                for key in ("side", "best", "limp", "straw", "why"):
                    self.assertTrue(str(item[side][key]).strip(), f"{ident}.{side}.{key}")
        self.assertEqual(len(WORDS["limp_says"]), 10)
        self.assertEqual(len(WORDS["straw_says"]), 8)
        for host in HOSTS:
            for key in ("title", "line", "says"):
                self.assertTrue(WORDS["verdicts"][host][key])

    def test_no_slip_is_longer_than_fits_at_360(self):
        for item in WORDS["arguments"]:
            for side in ("a", "b"):
                for key in ("best", "limp", "straw"):
                    text = item[side][key]
                    self.assertLessEqual(len(text), 120, f"{item['id']} {side} {key} is {len(text)} characters")

    def test_every_id_has_its_voices(self):
        for item in WORDS["arguments"]:
            for prefix in ("q", "r"):
                key = f"{prefix}-{item['id']}"
                self.assertIn(key, VOICES, key)
                self.assertTrue((PLAY / "voice" / VOICES[key]["file"]).is_file(), key)
        for i in range(1, 11):
            self.assertTrue((PLAY / "voice" / VOICES[f"limp-{i}"]["file"]).is_file())
        for i in range(1, 9):
            self.assertTrue((PLAY / "voice" / VOICES[f"here-{i}"]["file"]).is_file())
        for host in HOSTS:
            self.assertTrue((PLAY / "voice" / VOICES[f"verdict-{host}"]["file"]).is_file())

    def test_every_picture_and_sound_the_data_names_exists(self):
        for name, info in PICS.items():
            self.assertTrue((PLAY / "pictures" / info["file"]).is_file(), name)
        for name, info in SOUNDS.items():
            self.assertTrue((PLAY / "sound" / info["file"]).is_file(), name)
        for host in HOSTS:
            self.assertIn(f"card-{host}", PICS)

    def test_the_plain_list_is_there_without_javascript_and_hides_wrong_answers(self):
        out = self.built()
        page = (out / "play" / "index.html").read_text(encoding="utf-8")
        plain = html.unescape(page.split('id="main"')[1].split('id="fg"')[0])
        self.assertIn("How fair are you?", plain)
        for item in WORDS["arguments"]:
            self.assertIn(f'id="{item["id"]}"', plain)
            self.assertIn(item["q"], plain)
            self.assertIn(item["a"]["best"], plain)
            self.assertIn(item["b"]["best"], plain)
            self.assertIn(item["ruling"], plain)
            self.assertNotIn(item["a"]["limp"], plain)
            self.assertNotIn(item["b"]["limp"], plain)
            self.assertNotIn(item["a"]["straw"], plain)
            self.assertNotIn(item["b"]["straw"], plain)
        self.assertIn('id="fg-data"', page)
        data = json.loads(re.search(r'<script type="application/json" id="fg-data">(.*?)</script>', page, re.S).group(1))
        self.assertEqual(len(data["arguments"]), len(WORDS["arguments"]))

    def test_the_page_asks_nobody_but_us(self):
        out = self.built()
        page = (out / "play" / "index.html").read_text(encoding="utf-8")
        js = (out / "assets" / "js" / "play.js").read_text(encoding="utf-8")
        policy = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', page).group(1)
        self.assertIn("connect-src 'self';", policy)
        self.assertNotIn("workers.dev", policy)
        self.assertNotIn("decapi.me", policy)
        self.assertIn("media-src 'self'", policy)
        self.assertNotIn("/assets/js/site.js", page)
        for call in ("localStorage", "sessionStorage", "cookie", "sendBeacon", "indexedDB"):
            self.assertNotIn(call, js)
        self.assertNotIn("fetch(", js)
        for url in re.findall(r"https?://[^\"'\s]+", page):
            self.assertTrue(url.startswith("https://pausebreak.live"), url)
        self.assertNotIn("XMLHttpRequest", js)

    def test_share_card_argue_link_and_sitemap(self):
        out = self.built()
        self.assertTrue((out / "assets" / "img" / "share-play.jpg").is_file())
        page = (out / "play" / "index.html").read_text(encoding="utf-8")
        self.assertIn('content="https://pausebreak.live/assets/img/share-play.jpg"', page)
        argue = (out / "argue" / "index.html").read_text(encoding="utf-8")
        tips = argue.split('class="ar-tips"')[1].split("</ul>")[1]
        self.assertIn("Not ready to argue? Play Fair Game first.", tips)
        self.assertIn('href="/play/"', argue)
        self.assertIn("/play/</loc>", (out / "sitemap.xml").read_text(encoding="utf-8"))
        home = (out / "index.html").read_text(encoding="utf-8")
        self.assertNotIn('href="/play/"', home.split("<nav")[1].split("</nav>")[0])

    def test_copy_on_the_page_has_no_team_or_tool_names(self):
        out = self.built()
        page = (out / "play" / "index.html").read_text(encoding="utf-8")
        visible = re.sub(r"<script[\s\S]*?</script>", "", page)
        for word in ("Grok", "ChatGPT", "Claude", "Gemini", "Aerie", "The Den", "Cursor"):
            self.assertNotIn(word, visible)

    def test_play_page_respects_base_path(self):
        out = self.built("/pausebreak")
        page = (out / "play" / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/pausebreak/assets/css/play.css?v=t3st"', page)
        self.assertIn('src="/pausebreak/assets/js/play.js?v=t3st"', page)
        self.assertIn('href="/pausebreak/argue/"', page)


if __name__ == "__main__":
    unittest.main()
