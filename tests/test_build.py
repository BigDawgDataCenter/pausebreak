"""Tests for scripts/build.py. Run: python3 -m unittest discover -s tests"""
import base64
import hashlib
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build  # noqa: E402

PAGES = ["index.html", "mug-network/index.html", "live/index.html", "privacy/index.html",
         "appeals/index.html", "404.html"]


class BuildTest(unittest.TestCase):
    def built(self, base=""):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        out = Path(tmp.name) / "site"
        build.build(out, "t3st", base)
        return out

    def test_every_page_builds_clean(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            self.assertNotIn("{{", text.split('id="pb-data"')[0], page)
            self.assertIn("?v=t3st", text, page)
        self.assertTrue((out / ".nojekyll").exists())
        self.assertTrue((out / "assets" / "js" / "site.js").exists())
        self.assertFalse((out / "_partials").exists())

    def test_policy_allows_exactly_the_inline_script(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            scripts = re.findall(r"<script(?![^>]*\bsrc=)(?![^>]*application/json)[^>]*>(.*?)</script>", text, re.S)
            self.assertEqual(len(scripts), 1, page)
            digest = base64.b64encode(hashlib.sha256(scripts[0].encode()).digest()).decode()
            self.assertIn(f"'sha256-{digest}'", text, page)
            self.assertNotIn("unsafe-inline", text, page)

    def test_base_path_prefixes_every_local_link(self):
        out = self.built("/pausebreak")
        text = (out / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/pausebreak/assets/css/site.css?v=t3st"', text)
        self.assertIn('href="/pausebreak/mug-network/"', text)
        self.assertNotRegex(text, r'(?:href|src)="/(?!pausebreak/|/)')

    def test_only_the_live_page_may_reach_twitch(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            policy = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', text).group(1)
            if page == "live/index.html":
                self.assertIn("connect-src 'self' https://decapi.me;", policy)
                self.assertIn("frame-src https://www.youtube-nocookie.com https://player.twitch.tv;", policy)
            else:
                self.assertIn("connect-src 'self';", policy, page)
                self.assertNotIn("twitch", policy, page)
                self.assertNotIn("decapi", policy, page)

    def test_live_page_carries_its_data_and_script(self):
        out = self.built()
        text = (out / "live" / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="/assets/js/live.js?v=t3st"', text)
        self.assertIn('<script type="application/json" id="pb-live">{"channel":"pausebreaktv"', text)
        self.assertIn('class="rundown__row"', text)
        self.assertIn('href="https://www.twitch.tv/PauseBreakTV"', text)
        self.assertTrue((out / "assets" / "js" / "live.js").exists())

    def test_every_page_links_twitch_and_the_live_page(self):
        out = self.built()
        for page in PAGES:
            text = (out / page).read_text(encoding="utf-8")
            self.assertIn('href="https://www.twitch.tv/PauseBreakTV"', text, page)
            if page != "live/index.html":
                self.assertIn('href="/live/"', text, page)

    def test_appeals_page_writes_an_email_without_showing_the_address(self):
        out = self.built()
        text = (out / "appeals" / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="/assets/js/appeal.js?v=t3st"', text)
        self.assertIn('<form class="appeal needs-js" id="appeal">', text)
        self.assertNotRegex(text, r"<form[^>]*\baction=")
        self.assertIn("form-action 'none'", text)
        self.assertNotIn("pausebreaknetwork@", text)  # appeal.js puts the address together
        js = (out / "assets" / "js" / "appeal.js").read_text(encoding="utf-8")
        self.assertNotIn("pausebreaknetwork@", js)
        for call in ("fetch(", "XMLHttpRequest", "sendBeacon", "localStorage", "cookie"):
            self.assertNotIn(call, js)
        for page in PAGES:
            self.assertIn('href="/appeals/"', (out / page).read_text(encoding="utf-8"), page)
        self.assertIn("/appeals/</loc>", (out / "sitemap.xml").read_text(encoding="utf-8"))

    def test_next_broadcast_time_reads_in_eastern(self):
        site = build.Site("t3st")
        site.stream["next"]["start"] = "2026-12-10T23:00:00Z"
        self.assertEqual(site.next_when(), "Thu, Dec 10 · 6 PM ET")
        site.stream["next"]["start"] = None
        self.assertEqual(site.next_when(), "Date coming soon")

    def test_live_data_cannot_close_its_script(self):
        site = build.Site("t3st")
        site.stream["next"]["title"] = "</script><b>x"
        self.assertNotIn("</script>", site.live_json())

    def test_episode_data_cannot_close_its_script(self):
        site = build.Site("t3st")
        site.eps[0]["title"] = "</script><b>x"
        self.assertNotIn("</script>", site.data_json())


if __name__ == "__main__":
    unittest.main()
